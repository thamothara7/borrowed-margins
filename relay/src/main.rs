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
        .arg(format!("book:{id}"))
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
    let id = Uuid::parse_str(&id).map_err(|_| StatusCode::NOT_FOUND)?;
    let mut conn = connection(&client).await?;
    redis::cmd("GET")
        .arg(format!("book:{id}"))
        .query_async::<Option<Vec<u8>>>(&mut conn)
        .await
        .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?
        .ok_or(StatusCode::NOT_FOUND)
}

#[tokio::main]
async fn main() {
    let client = redis::Client::open(env::var("REDIS_URL").expect("set REDIS_URL"))
        .expect("invalid Redis URL");
    let app = Router::new()
        .route("/books", post(store))
        .route("/books/{id}", get(retrieve))
        .layer(DefaultBodyLimit::max(MAX_BYTES))
        .with_state(client);
    let bind = env::var("RELAY_BIND").unwrap_or_else(|_| "127.0.0.1:4182".into());
    let listener = tokio::net::TcpListener::bind(bind)
        .await
        .expect("bind relay");
    axum::serve(listener, app).await.expect("serve relay");
}
