FROM rust:slim-bookworm AS build
WORKDIR /build
COPY Cargo.toml Cargo.lock ./
COPY src src
RUN cargo build --release --locked
FROM debian:bookworm-slim
COPY --from=build /build/target/release/margin-relay /usr/local/bin/margin-relay
USER 65534:65534
ENTRYPOINT ["margin-relay"]
