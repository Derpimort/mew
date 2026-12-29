use mew_chatgpt::{CredentialStore, Credentials, FileCredentialStore};
use std::{path::PathBuf, sync::RwLock};
use uuid::Uuid;

const SERVICE: &str = "mew";
const ACCOUNT: &str = "chatgpt-plan";

pub struct ChatGptSecretStore {
    file: FileCredentialStore,
    file_fallback: RwLock<bool>,
}

impl ChatGptSecretStore {
    pub fn new(path: PathBuf) -> Self {
        Self {
            file: FileCredentialStore::new(path),
            file_fallback: RwLock::new(false),
        }
    }

    fn entry() -> Result<keyring::Entry, String> {
        keyring::Entry::new(SERVICE, ACCOUNT)
            .map_err(|_| "the OS secret store is unavailable".into())
    }

    fn use_file(&self) {
        *self.file_fallback.write().expect("secret backend lock") = true;
    }
}

impl CredentialStore for ChatGptSecretStore {
    fn load(&self) -> Result<Option<Credentials>, String> {
        if !*self.file_fallback.read().expect("secret backend lock") {
            match Self::entry() {
                Err(_) => self.use_file(),
                Ok(entry) => match entry.get_password() {
                    Ok(json) => {
                        return serde_json::from_str(&json)
                            .map(Some)
                            .map_err(|_| "the saved ChatGPT sign-in could not be read".into());
                    }
                    Err(keyring::Error::NoEntry) => {}
                    Err(_) => self.use_file(),
                },
            }
        }
        let saved = self.file.load()?;
        if saved.is_some() {
            self.use_file();
        }
        Ok(saved)
    }

    fn save(&self, credentials: &Credentials) -> Result<(), String> {
        if !*self.file_fallback.read().expect("secret backend lock") {
            let json = serde_json::to_string(credentials).map_err(|error| error.to_string())?;
            if Self::entry()
                .and_then(|entry| entry.set_password(&json).map_err(|error| error.to_string()))
                .is_ok()
            {
                self.file.clear()?;
                return Ok(());
            }
            self.use_file();
        }
        self.file.save(credentials)
    }

    fn clear(&self) -> Result<(), String> {
        let file_result = self.file.clear();
        let keyring_result = Self::entry().and_then(|entry| match entry.delete_credential() {
            Ok(()) => Ok(()),
            Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err("the OS secret store could not be cleared".into()),
        });
        file_result.and(keyring_result)
    }

    fn description(&self) -> String {
        if *self.file_fallback.read().expect("secret backend lock") {
            self.file.description()
        } else {
            "OS secret store".into()
        }
    }
}

pub fn host_id(app: &tauri::AppHandle) -> Result<String, String> {
    use tauri::Manager;
    let path = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?
        .join("chatgpt-host-id");
    if let Ok(saved) = std::fs::read_to_string(&path) {
        let saved = saved.trim();
        if saved.starts_with("urn:uuid:") {
            return Ok(saved.to_string());
        }
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let id = format!("urn:uuid:{}", Uuid::new_v4());
    std::fs::write(path, &id).map_err(|error| error.to_string())?;
    Ok(id)
}
