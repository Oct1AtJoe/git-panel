use std::collections::HashMap;
use std::sync::OnceLock;

use tauri::http::{Request, Response, StatusCode};

static ICONS_JSON: &[u8] = include_bytes!("../../dist/tauri-assets/file-icons.json");

fn icon_map() -> &'static HashMap<String, String> {
    static CACHE: OnceLock<HashMap<String, String>> = OnceLock::new();
    CACHE.get_or_init(|| serde_json::from_slice(ICONS_JSON).unwrap_or_default())
}

fn text_response(status: StatusCode, body: &str) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header("content-type", "text/plain; charset=utf-8")
        .body(body.as_bytes().to_vec())
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

pub fn handle_request(request: Request<Vec<u8>>) -> Response<Vec<u8>> {
    let raw_path = request.uri().path();
    let trimmed = raw_path.trim_start_matches('/');
    let Some(key) = trimmed.strip_suffix(".svg") else {
        return text_response(StatusCode::NOT_FOUND, "not found");
    };
    if key.is_empty()
        || !key
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'-'))
    {
        return text_response(StatusCode::NOT_FOUND, "not found");
    }

    let Some(svg) = icon_map().get(key) else {
        return text_response(StatusCode::NOT_FOUND, "icon not found");
    };

    Response::builder()
        .status(StatusCode::OK)
        .header("content-type", "image/svg+xml; charset=utf-8")
        .header("cache-control", "public, max-age=86400")
        .header("access-control-allow-origin", "*")
        .body(svg.as_bytes().to_vec())
        .unwrap_or_else(|_| text_response(StatusCode::INTERNAL_SERVER_ERROR, "build response error"))
}
