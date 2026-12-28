use axum::{
    body::Bytes,
    extract::{DefaultBodyLimit, Path, State},
    http::StatusCode,
    routing::{get, post},
    Router,
};
use redis::aio::MultiplexedConnection;
use std::{env, time::Duration};
use uuid::Uuid;

const LIFETIME_SECONDS: u32 = 86400;
const MAX_BYTES: usize = 30_000_000;

fn parse_book_id(raw: &str) -> Result<Uuid, StatusCode> {
    Uuid::parse_str(raw).map_err(|_| StatusCode::NOT_FOUND)
}

fn book_key(id: Uuid) -> String {
    format!("book:{id}")
}

async fn connection(client: &redis::Client) -> Result<MultiplexedConnection, StatusCode> {
    let config = redis::AsyncConnectionConfig::new()
        .set_connection_timeout(Duration::from_secs(2))
        .set_response_timeout(Duration::from_secs(5));
    client
        .get_multiplexed_async_connection_with_config(&config)
        .await
        .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)
}

async fn store(
    State(client): State<redis::Client>,
    data: Bytes,
) -> Result<(StatusCode, String), StatusCode> {
    let mut conn = connection(&client).await?;
    let id = Uuid::new_v4();
    let result: Option<String> = redis::cmd("SET")
        .arg(book_key(id))
        .arg(data.as_ref())
        .arg("EX")
        .arg(LIFETIME_SECONDS)
        .arg("NX")
        .query_async(&mut conn)
        .await
        .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
    result
        .map(|_| (StatusCode::CREATED, id.to_string()))
        .ok_or(StatusCode::SERVICE_UNAVAILABLE)
}

async fn retrieve(
    State(client): State<redis::Client>,
    Path(id): Path<String>,
) -> Result<Vec<u8>, StatusCode> {
    let id = parse_book_id(&id)?;
    let mut conn = connection(&client).await?;
    redis::cmd("GET")
        .arg(book_key(id))
        .query_async::<Option<Vec<u8>>>(&mut conn)
        .await
        .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?
        .ok_or(StatusCode::NOT_FOUND)
}

fn build_router(client: redis::Client) -> Router {
    Router::new()
        .route("/books", post(store))
        .route("/books/{id}", get(retrieve))
        .layer(DefaultBodyLimit::max(MAX_BYTES))
        .with_state(client)
}

#[tokio::main]
async fn main() {
    let client = redis::Client::open(env::var("REDIS_URL").expect("set REDIS_URL"))
        .expect("invalid Redis URL");
    let app = build_router(client);
    let bind = env::var("RELAY_BIND").unwrap_or_else(|_| "127.0.0.1:4182".into());
    let listener = tokio::net::TcpListener::bind(bind)
        .await
        .expect("bind relay");
    axum::serve(listener, app).await.expect("serve relay");
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;
    use std::sync::{Arc, Mutex};
    use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
    use tokio::net::{TcpListener, TcpStream};

    async fn spawn_relay(redis_url: &str) -> String {
        let client = redis::Client::open(redis_url).expect("valid test redis url");
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let _ = axum::serve(listener, build_router(client)).await;
        });
        format!("127.0.0.1:{}", addr.port())
    }

    async fn send_http(addr: &str, method: &str, path: &str, body: &[u8]) -> (u16, String) {
        let mut stream = TcpStream::connect(addr).await.unwrap();
        let req = format!(
            "{method} {path} HTTP/1.1\r\nHost: {addr}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            body.len()
        );
        stream.write_all(req.as_bytes()).await.unwrap();
        if !body.is_empty() {
            stream.write_all(body).await.unwrap();
        }
        let mut raw = Vec::new();
        stream.read_to_end(&mut raw).await.unwrap();
        let text = String::from_utf8_lossy(&raw).into_owned();
        let (head, resp_body) = text.split_once("\r\n\r\n").unwrap_or((&text, ""));
        let status = head
            .lines()
            .next()
            .and_then(|line| line.split_whitespace().nth(1))
            .and_then(|code| code.parse::<u16>().ok())
            .unwrap_or(0);
        (status, resp_body.to_string())
    }

    async fn read_resp_args(reader: &mut BufReader<tokio::net::tcp::OwnedReadHalf>) -> Option<Vec<Vec<u8>>> {
        let mut line = String::new();
        if reader.read_line(&mut line).await.ok()? == 0 {
            return None;
        }
        let trimmed = line.trim_end();
        let count: usize = trimmed.strip_prefix('*')?.parse().ok()?;
        let mut args = Vec::with_capacity(count);
        for _ in 0..count {
            line.clear();
            reader.read_line(&mut line).await.ok()?;
            let len: usize = line.trim_end().strip_prefix('$')?.parse().ok()?;
            let mut buf = vec![0u8; len];
            reader.read_exact(&mut buf).await.ok()?;
            let mut crlf = [0u8; 2];
            reader.read_exact(&mut crlf).await.ok()?;
            args.push(buf);
        }
        Some(args)
    }

    async fn spawn_mock_redis() -> (String, Arc<Mutex<Vec<String>>>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let store: Arc<Mutex<HashMap<String, Vec<u8>>>> = Arc::new(Mutex::new(HashMap::new()));
        let set_commands: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new()));
        let store_clone = store.clone();
        let cmds_clone = set_commands.clone();

        tokio::spawn(async move {
            while let Ok((socket, _)) = listener.accept().await {
                let store = store_clone.clone();
                let cmds = cmds_clone.clone();
                tokio::spawn(async move {
                    let (r, mut w) = socket.into_split();
                    let mut reader = BufReader::new(r);
                    while let Some(args) = read_resp_args(&mut reader).await {
                        let cmd = String::from_utf8_lossy(&args[0]).to_ascii_uppercase();
                        match cmd.as_str() {
                            "SET" if args.len() >= 3 => {
                                let key = String::from_utf8_lossy(&args[1]).into_owned();
                                let val = args[2].clone();
                                let opts: Vec<String> = args[3..]
                                    .iter()
                                    .map(|b| String::from_utf8_lossy(b).into_owned())
                                    .collect();
                                cmds.lock().unwrap().push(format!("{} {}", key, opts.join(" ")));
                                let inserted = {
                                    let mut map = store.lock().unwrap();
                                    if opts.iter().any(|o| o.eq_ignore_ascii_case("NX")) && map.contains_key(&key) {
                                        false
                                    } else {
                                        map.insert(key, val);
                                        true
                                    }
                                };
                                let reply: &[u8] = if inserted { b"+OK\r\n" } else { b"$-1\r\n" };
                                let _ = w.write_all(reply).await;
                            }
                            "GET" if args.len() >= 2 => {
                                let key = String::from_utf8_lossy(&args[1]).into_owned();
                                let maybe = store.lock().unwrap().get(&key).cloned();
                                match maybe {
                                    Some(val) => {
                                        let hdr = format!("${}\r\n", val.len());
                                        let _ = w.write_all(hdr.as_bytes()).await;
                                        let _ = w.write_all(&val).await;
                                        let _ = w.write_all(b"\r\n").await;
                                    }
                                    None => {
                                        let _ = w.write_all(b"$-1\r\n").await;
                                    }
                                }
                            }
                            "PING" => {
                                let _ = w.write_all(b"+PONG\r\n").await;
                            }
                            "HELLO" | "CLIENT" => {
                                let _ = w.write_all(b"-ERR unknown command\r\n").await;
                            }
                            _ => {
                                let _ = w.write_all(b"+OK\r\n").await;
                            }
                        }
                    }
                });
            }
        });

        (format!("redis://127.0.0.1:{}", addr.port()), set_commands)
    }

    #[test]
    fn validates_uuid_and_namespaces_keys() {
        let valid = Uuid::new_v4();
        assert_eq!(parse_book_id(&valid.to_string()).unwrap(), valid);
        assert_eq!(book_key(valid), format!("book:{valid}"));
        assert_eq!(LIFETIME_SECONDS, 86400);
        assert_eq!(MAX_BYTES, 30_000_000);
        for bad in ["", "not-a-uuid", "../secret", "1234", "00000000-0000-0000-0000-00000000000z"] {
            assert_eq!(parse_book_id(bad).unwrap_err(), StatusCode::NOT_FOUND);
        }
    }

    #[tokio::test]
    async fn rejects_invalid_ids_and_unknown_routes_without_hitting_redis() {
        let addr = spawn_relay("redis://127.0.0.1:1").await;
        let (s1, _) = send_http(&addr, "GET", "/books/not-a-uuid", b"").await;
        let (s2, _) = send_http(&addr, "GET", "/books/../admin", b"").await;
        let (s3, _) = send_http(&addr, "GET", "/unknown", b"").await;
        assert_eq!(s1, 404);
        assert_eq!(s2, 404);
        assert_eq!(s3, 404);
    }

    #[tokio::test]
    async fn returns_503_when_redis_is_unreachable() {
        let addr = spawn_relay("redis://127.0.0.1:1").await;
        let valid = Uuid::new_v4();
        let (post_status, _) = send_http(&addr, "POST", "/books", b"{\"ok\":true}").await;
        let (get_status, _) = send_http(&addr, "GET", &format!("/books/{valid}"), b"").await;
        assert_eq!(post_status, 503);
        assert_eq!(get_status, 503);
    }

    #[tokio::test]
    async fn stores_with_24h_ttl_nx_retrieves_exact_payload_and_returns_404_when_missing() {
        let (redis_url, cmds) = spawn_mock_redis().await;
        let addr = spawn_relay(&redis_url).await;
        let payload = br#"{"format":"bm-book-1","title":"Test"}"#;

        let (create_status, id_text) = send_http(&addr, "POST", "/books", payload).await;
        assert_eq!(create_status, 201);
        let id = Uuid::parse_str(id_text.trim()).expect("relay returned valid UUID");

        let recorded = cmds.lock().unwrap().clone();
        assert_eq!(recorded.len(), 1);
        assert_eq!(recorded[0], format!("book:{id} EX 86400 NX"));

        let (get_status, body) = send_http(&addr, "GET", &format!("/books/{id}"), b"").await;
        assert_eq!(get_status, 200);
        assert_eq!(body.as_bytes(), payload);

        let missing = Uuid::new_v4();
        let (miss_status, _) = send_http(&addr, "GET", &format!("/books/{missing}"), b"").await;
        assert_eq!(miss_status, 404);
    }
}
