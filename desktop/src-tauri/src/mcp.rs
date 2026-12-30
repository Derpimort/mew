use mew_bridge::{McpServer, WebviewResponse};
use serde::Serialize;
use tauri::{AppHandle, Emitter};
use tokio::sync::Mutex;

#[derive(Clone, Serialize)]
pub struct McpEndpoint {
    pub port: u16,
}

#[derive(Default)]
pub struct McpServerState(pub Mutex<Option<McpServer>>);

#[tauri::command]
pub async fn mcp_server_set_enabled(
    app: AppHandle,
    state: tauri::State<'_, McpServerState>,
    enabled: bool,
) -> Result<Option<McpEndpoint>, String> {
    if !enabled {
        let server = state.0.lock().await.take();
        if let Some(server) = server {
            server.stop().await;
        }
        return Ok(None);
    }
    let mut current = state.0.lock().await;
    if let Some(server) = current.as_ref() {
        return Ok(Some(McpEndpoint {
            port: server.port(),
        }));
    }

    let webview = app.clone();
    let server = McpServer::start(move |request| {
        webview
            .emit("mew://mcp-request", request)
            .map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?;
    let endpoint = McpEndpoint {
        port: server.port(),
    };
    *current = Some(server);
    Ok(Some(endpoint))
}

#[tauri::command]
pub async fn mcp_respond(
    state: tauri::State<'_, McpServerState>,
    id: String,
    status: u16,
    body: String,
) -> Result<(), String> {
    let current = state.0.lock().await;
    let server = current.as_ref().ok_or("the local tool server is off")?;
    if server
        .bridge()
        .respond(&id, WebviewResponse { status, body })
    {
        Ok(())
    } else {
        Err("the local tool request has already finished".into())
    }
}
