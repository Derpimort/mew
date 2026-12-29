use mew_chatgpt::{CredentialStore, Credentials};
#[cfg(target_os = "linux")]
use mew_chatgpt::FileCredentialStore;
#[cfg(target_os = "linux")]
use std::{path::PathBuf, sync::RwLock};
use uuid::Uuid;

const SERVICE: &str = "mew";
const ACCOUNT: &str = "chatgpt-plan";

pub struct ChatGptSecretStore {
    #[cfg(target_os = "linux")]
    file: FileCredentialStore,
    #[cfg(target_os = "linux")]
    file_fallback: RwLock<bool>,
}

impl ChatGptSecretStore {
    #[cfg(target_os = "linux")]
    pub fn new(path: PathBuf) -> Self {
        Self {
            file: FileCredentialStore::new(path),
            file_fallback: RwLock::new(false),
        }
    }

    #[cfg(not(target_os = "linux"))]
    pub fn new(_path: std::path::PathBuf) -> Self {
        Self {}
    }

    fn entry() -> Result<keyring::Entry, String> {
        keyring::Entry::new(SERVICE, ACCOUNT)
            .map_err(|_| "the OS secret store is unavailable".into())
    }

    #[cfg(target_os = "linux")]
    fn use_file(&self) {
        *self.file_fallback.write().expect("secret backend lock") = true;
    }

    fn read_os() -> Result<Option<Vec<u8>>, String> {
        match Self::entry()?.get_secret() {
            Ok(bytes) => Ok(Some(bytes)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(_) => Err("the OS secret store could not be read".into()),
        }
    }

    fn parse(bytes: Vec<u8>) -> Result<Option<Credentials>, String> {
        serde_json::from_slice(&bytes)
            .map(Some)
            .map_err(|_| "the saved ChatGPT sign-in could not be read".into())
    }
}

impl CredentialStore for ChatGptSecretStore {
    fn load(&self) -> Result<Option<Credentials>, String> {
        #[cfg(target_os = "linux")]
        if !*self.file_fallback.read().expect("secret backend lock") {
            match Self::read_os() {
                Ok(Some(bytes)) => return Self::parse(bytes),
                Ok(None) => {}
                Err(_) => self.use_file(),
            }
        }
        #[cfg(not(target_os = "linux"))]
        if let Some(bytes) = Self::read_os()? {
            return Self::parse(bytes);
        }
        #[cfg(not(target_os = "linux"))]
        return Ok(None);

        #[cfg(target_os = "linux")]
        {
            let saved = self.file.load()?;
            if saved.is_some() {
                self.use_file();
            }
            Ok(saved)
        }
    }

    fn save(&self, credentials: &Credentials) -> Result<(), String> {
        let json = serde_json::to_vec(credentials).map_err(|error| error.to_string())?;
        if Self::entry()
            .and_then(|entry| entry.set_secret(&json).map_err(|error| error.to_string()))
            .is_ok()
        {
            #[cfg(target_os = "linux")]
            {
                self.file.clear()?;
                *self.file_fallback.write().expect("secret backend lock") = false;
            }
            return Ok(());
        }
        #[cfg(not(target_os = "linux"))]
        return Err("ChatGPT sign-in needs the OS credential store; enable it and try again.".into());

        #[cfg(target_os = "linux")]
        {
            self.use_file();
            self.file.save(credentials)
        }
    }

    fn clear(&self) -> Result<(), String> {
        #[cfg(target_os = "linux")]
        let file_result = self.file.clear();
        #[cfg(not(target_os = "linux"))]
        let file_result = Ok(());
        let keyring_result = Self::entry().and_then(|entry| match entry.delete_credential() {
            Ok(()) => Ok(()),
            Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err("the OS secret store could not be cleared".into()),
        });
        file_result.and(keyring_result)
    }

    fn description(&self) -> String {
        #[cfg(target_os = "linux")]
        if *self.file_fallback.read().expect("secret backend lock") {
            return self.file.description();
        }
        "OS secret store".into()
    }
}

pub fn host_id(app: &tauri::AppHandle) -> Result<String, String> {
    use tauri::Manager;
    let path = app
        .path()
        .app_local_data_dir()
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
