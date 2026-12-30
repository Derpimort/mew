use serde::{Deserialize, Serialize};
use std::{fs, path::PathBuf};

#[derive(Clone, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Credentials {
    pub client_id: String,
    pub subject: String,
    pub email: Option<String>,
    pub refresh_token: String,
    pub scopes: Vec<String>,
}

pub trait CredentialStore: Send + Sync {
    fn load(&self) -> Result<Option<Credentials>, String>;
    fn save(&self, credentials: &Credentials) -> Result<(), String>;
    fn clear(&self) -> Result<(), String>;
    fn description(&self) -> String;
}

pub struct FileCredentialStore {
    path: PathBuf,
}

impl FileCredentialStore {
    pub fn new(path: PathBuf) -> Self {
        Self { path }
    }

    #[cfg(unix)]
    fn write_private(&self, json: &[u8]) -> Result<(), String> {
        use std::io::Write;
        use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
        if let Some(parent) = self.path.parent() {
            fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        }
        let temporary = self.path.with_extension("tmp");
        let mut file = fs::OpenOptions::new()
            .create(true)
            .truncate(true)
            .write(true)
            .mode(0o600)
            .open(&temporary)
            .map_err(|error| error.to_string())?;
        /* `mode` applies only when the file is created: a temp file an earlier
           run left behind keeps its old mode, so set it on every open, before
           the token is written (as mew-agent's write_private does) */
        file.set_permissions(fs::Permissions::from_mode(0o600))
            .map_err(|error| error.to_string())?;
        file.write_all(json).map_err(|error| error.to_string())?;
        file.sync_all().map_err(|error| error.to_string())?;
        fs::rename(temporary, &self.path).map_err(|error| error.to_string())
    }

    #[cfg(not(unix))]
    fn write_private(&self, _json: &[u8]) -> Result<(), String> {
        Err("the private file fallback needs Unix owner permissions; enable the OS credential store".into())
    }
}

impl CredentialStore for FileCredentialStore {
    fn load(&self) -> Result<Option<Credentials>, String> {
        match fs::read(&self.path) {
            Ok(bytes) => serde_json::from_slice(&bytes)
                .map(Some)
                .map_err(|_| "the saved ChatGPT sign-in could not be read".into()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(error) => Err(error.to_string()),
        }
    }

    fn save(&self, credentials: &Credentials) -> Result<(), String> {
        let json = serde_json::to_vec(credentials).map_err(|error| error.to_string())?;
        self.write_private(&json)
    }

    fn clear(&self) -> Result<(), String> {
        match fs::remove_file(&self.path) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(error) => Err(error.to_string()),
        }
    }

    fn description(&self) -> String {
        "owner-only file (0600), because no OS secret service answered".into()
    }
}
