use crate::secrets::{host_id, ChatGptSecretStore};
use mew_chatgpt::{AccessToken, AccountStatus, ChatGptService, SignOutResult};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Manager};

#[derive(Default)]
pub struct ChatGptState(pub Mutex<Option<Arc<ChatGptService>>>);

impl ChatGptState {
    pub fn initialize(&self, app: &AppHandle) -> Result<(), String> {
        let path = app
            .path()
            .app_local_data_dir()
            .map_err(|error| error.to_string())?
            .join("chatgpt")
            .join("credentials.json");
        let store = Arc::new(ChatGptSecretStore::new(path));
        let service = Arc::new(ChatGptService::new(store, host_id(app)?));
        *self.0.lock().expect("ChatGPT state lock") = Some(service);
        Ok(())
    }

    fn service(&self) -> Result<Arc<ChatGptService>, String> {
        self.0
            .lock()
            .expect("ChatGPT state lock")
            .clone()
            .ok_or_else(|| {
                "ChatGPT sign-in is unavailable in this shell; restart MEW and try again.".into()
            })
    }
}

#[tauri::command]
pub fn chatgpt_status(
    state: tauri::State<'_, ChatGptState>,
) -> Result<Option<AccountStatus>, String> {
    state.service()?.status().map_err(|error| error.to_string())
}

#[tauri::command]
pub fn chatgpt_begin(
    state: tauri::State<'_, ChatGptState>,
    redirect_uri: String,
    state_value: String,
    nonce: String,
    challenge: String,
) -> Result<String, String> {
    state
        .service()?
        .begin(&redirect_uri, &state_value, &nonce, &challenge)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn chatgpt_exchange(
    state: tauri::State<'_, ChatGptState>,
    code: String,
    client_id: Option<String>,
    redirect_uri: String,
    verifier: String,
    nonce: String,
) -> Result<AccountStatus, String> {
    state
        .service()?
        .exchange(
            &code,
            client_id.as_deref(),
            &redirect_uri,
            &verifier,
            &nonce,
        )
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn chatgpt_access_token(
    state: tauri::State<'_, ChatGptState>,
) -> Result<Option<AccessToken>, String> {
    state
        .service()?
        .access_token()
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn chatgpt_sign_out(
    state: tauri::State<'_, ChatGptState>,
) -> Result<SignOutResult, String> {
    state
        .service()?
        .sign_out()
        .await
        .map_err(|error| error.to_string())
}
