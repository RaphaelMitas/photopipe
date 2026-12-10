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
            if line.trim().is_empty() {
                continue;
            }
            let (server, writer) = (Arc::clone(&self), Arc::clone(&writer));
            thread::spawn(move || {
                let reply = match serde_json::from_str::<Value>(&line) {
                    Ok(message) => server.handle(&message),
                    Err(e) => Some(reply(Value::Null, Err((-32700, e.to_string())))),
                };
                if let Some(reply) = reply {
                    send(&writer, &reply);
                }
            });
        }
    }

    pub fn handle(&self, message: &Value) -> Option<Value> {
        let method = message["method"].as_str()?;
        let id = message.get("id")?.clone();
        let result = match method {
            "tools/call" => tools::call(&message["params"], &self.access, &self.bridge),
            _ => Err((-32601, format!("unknown method {method}"))),
        };
        Some(reply(id, result))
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

#[cfg(test)]
mod tests {
    use super::super::access::{Access, Act, See};
    use super::*;
    use crate::defaults::{remove_suite, test_suite};

    fn server(tag: &str, access: Access) -> (Arc<Server>, String) {
        let suite = test_suite(&format!("mcp-{tag}"));
        let store = Arc::new(AccessStore::load(Some(&suite)));
        store.set(access);
        let bridge = Arc::new(Bridge::new(|_| Err("no window in tests".into())));
        (Server::new(store, bridge), suite)
    }

    fn refusal(server: &Server, tool: &str) -> String {
        let answer = server
            .handle(&json!({
                "jsonrpc": "2.0", "id": 3, "method": "tools/call",
                "params": { "name": tool, "arguments": { "photos": ["a/b.jpg"] } }
            }))
            .unwrap();
        assert_eq!(answer["result"]["isError"], true);
        answer["result"]["content"][0]["text"]
            .as_str()
            .unwrap()
            .to_owned()
    }

    #[test]
    fn a_tool_above_the_level_is_refused_with_the_setting_to_change() {
        let details = Access {
            see: See::Details,
            act: Act::Off,
        };
        let (server, suite) = server("refused", details);
        assert!(refusal(&server, "look").contains("Settings"));
        server.access.set(Access {
            see: See::Pictures,
            act: Act::Cull,
        });
        assert!(refusal(&server, "trash").contains("do everything"));
        remove_suite(&suite);
    }

    #[test]
    fn a_second_server_does_not_take_over_a_live_socket() {
        let (server, suite) = server("socket", Access::default());
        let path = std::env::temp_dir().join(format!("pp-mcp-{}.sock", std::process::id()));
        server.listen(&path).unwrap();
        assert!(server.listen(&path).is_err());
        let _ = std::fs::remove_file(&path);
        remove_suite(&suite);
    }
}
