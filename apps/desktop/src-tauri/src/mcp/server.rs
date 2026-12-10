use super::access::AccessStore;
use super::bridge::Bridge;
use super::tools;
use serde_json::{json, Value};
use std::io::{self, BufRead, BufReader, Write};
use std::os::unix::fs::PermissionsExt;
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

const WRITE_TIMEOUT: Duration = Duration::from_secs(30);

pub struct Server {
    access: Arc<AccessStore>,
    bridge: Arc<Bridge>,
}

impl Server {
    pub fn new(access: Arc<AccessStore>, bridge: Arc<Bridge>) -> Arc<Self> {
        Arc::new(Server { access, bridge })
    }

    pub fn listen(self: &Arc<Self>, path: &Path) -> io::Result<()> {
        if UnixStream::connect(path).is_ok() {
            return Err(io::Error::new(
                io::ErrorKind::AddrInUse,
                "another Photopipe answers agents",
            ));
        }
        let _ = std::fs::remove_file(path);
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let listener = UnixListener::bind(path)?;
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600))?;
        let server = Arc::clone(self);
        thread::spawn(move || {
            for stream in listener.incoming() {
                match stream {
                    Ok(stream) => {
                        let server = Arc::clone(&server);
                        thread::spawn(move || server.serve(stream));
                    }
                    Err(_) => thread::sleep(Duration::from_millis(100)),
                }
            }
        });
        Ok(())
    }

    fn serve(self: Arc<Self>, stream: UnixStream) {
        let Ok(writer) = stream.try_clone() else {
            return;
        };
        let _ = writer.set_write_timeout(Some(WRITE_TIMEOUT));
        let writer = Arc::new(Mutex::new(writer));
        for line in BufReader::new(stream).lines() {
            let Ok(line) = line else { break };
            let (server, writer) = (Arc::clone(&self), Arc::clone(&writer));
            thread::spawn(move || {
                if let Some(reply) = respond(&line, |message| server.handle(message)) {
                    send(&writer, &reply);
                }
            });
        }
    }

    fn handle(&self, message: &Value) -> Option<Value> {
        let method = message["method"].as_str()?;
        let id = message.get("id")?.clone();
        let result = match method {
            "tools/call" => tools::call(&message["params"], &self.access, &self.bridge),
            _ => Err((-32601, format!("unknown method {method}"))),
        };
        Some(reply(id, result))
    }
}

pub fn respond(line: &str, handle: impl FnOnce(&Value) -> Option<Value>) -> Option<Value> {
    if line.trim().is_empty() {
        return None;
    }
    match serde_json::from_str::<Value>(line) {
        Ok(message) => handle(&message),
        Err(e) => Some(reply(Value::Null, Err((-32700, e.to_string())))),
    }
}

pub fn reply(id: Value, result: Result<Value, (i64, String)>) -> Value {
    match result {
        Ok(result) => json!({ "jsonrpc": "2.0", "id": id, "result": result }),
        Err((code, message)) => {
            json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
        }
    }
}

fn send(writer: &Mutex<UnixStream>, message: &Value) {
    let mut writer = writer.lock().unwrap();
    if writeln!(writer, "{message}").is_err() {
        let _ = writer.shutdown(std::net::Shutdown::Both);
    }
}
