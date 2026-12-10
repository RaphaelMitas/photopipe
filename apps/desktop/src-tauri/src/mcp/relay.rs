use super::access::AccessStore;
use super::server::{reply, respond};
use super::tools;
use serde_json::{json, Value};
use std::io::{self, BufRead, BufReader, Write};
use std::os::unix::net::UnixStream;
use std::path::PathBuf;
use std::process::ExitCode;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

const PROTOCOL: &str = "2025-06-18";

const ACCESS_POLL: Duration = Duration::from_secs(2);

const CLOSED: &str = "Photopipe is not open. Ask the user to open it, then try again.";

const QUIT: &str = "Photopipe closed before it answered, so the call may or may not have gone through. Ask the user to open Photopipe, then check before trying again.";

type Out = Arc<Mutex<dyn Write + Send>>;

pub fn run() -> ExitCode {
    let relay = Relay::new(
        Arc::new(AccessStore::load(None)),
        super::socket_path(),
        Arc::new(Mutex::new(io::stdout())),
    );
    relay.announce_access_changes();
    relay.serve(io::stdin().lock());
    ExitCode::SUCCESS
}

struct Relay {
    access: Arc<AccessStore>,
    socket: PathBuf,
    out: Out,
    app: Mutex<Option<App>>,
}

struct App {
    writer: UnixStream,
    waiting: Arc<Mutex<Vec<Value>>>,
}

impl Relay {
    fn new(access: Arc<AccessStore>, socket: PathBuf, out: Out) -> Self {
        Relay {
            access,
            socket,
            out,
            app: Mutex::new(None),
        }
    }

    fn serve(&self, input: impl BufRead) {
        for line in input.lines() {
            let Ok(line) = line else { break };
            if let Some(answer) = respond(&line, |message| self.handle(message, &line)) {
                send(&self.out, &answer);
            }
        }
    }

    fn handle(&self, message: &Value, line: &str) -> Option<Value> {
        let method = message["method"].as_str()?;
        let id = message.get("id")?.clone();
        let params = &message["params"];
        let access = self.access.get();
        let result = match method {
            "initialize" => Ok(json!({
                "protocolVersion": params["protocolVersion"].as_str().unwrap_or(PROTOCOL),
                "capabilities": { "tools": { "listChanged": true } },
                "serverInfo": { "name": "photopipe", "version": env!("CARGO_PKG_VERSION") },
                "instructions": tools::instructions(access),
            })),
            "ping" => Ok(json!({})),
            "tools/list" => Ok(json!({ "tools": tools::list(access) })),
            "tools/call" if self.forward(&id, line) => return None,
            "tools/call" => Ok(tools::failure(CLOSED)),
            _ => Err((-32601, format!("unknown method {method}"))),
        };
        Some(reply(id, result))
    }

    fn forward(&self, id: &Value, line: &str) -> bool {
        let mut app = self.app.lock().unwrap();
        if app.as_mut().is_some_and(|open| open.send(id, line)) {
            return true;
        }
        *app = self.connect();
        app.as_mut().is_some_and(|open| open.send(id, line))
    }

    fn connect(&self) -> Option<App> {
        let writer = UnixStream::connect(&self.socket).ok()?;
        let reader = writer.try_clone().ok()?;
        let waiting = Arc::new(Mutex::new(Vec::new()));
        let (out, unanswered) = (Arc::clone(&self.out), Arc::clone(&waiting));
        thread::spawn(move || pass_answers_back(reader, &out, &unanswered));
        Some(App { writer, waiting })
    }

    fn announce_access_changes(&self) {
        let (access, out) = (Arc::clone(&self.access), Arc::clone(&self.out));
        let mut announced = access.get();
        thread::spawn(move || loop {
            thread::sleep(ACCESS_POLL);
            let now = access.get();
            if now != announced {
                announced = now;
                send(
                    &out,
                    &json!({ "jsonrpc": "2.0", "method": "notifications/tools/list_changed" }),
                );
            }
        });
    }
}

impl App {
    fn send(&mut self, id: &Value, line: &str) -> bool {
        self.waiting.lock().unwrap().push(id.clone());
        if writeln!(self.writer, "{line}").is_ok() {
            return true;
        }
        let mut waiting = self.waiting.lock().unwrap();
        let answered_as_quit = !waiting.contains(id);
        waiting.retain(|waiting| waiting != id);
        answered_as_quit
    }
}

fn pass_answers_back(reader: UnixStream, out: &Out, waiting: &Mutex<Vec<Value>>) {
    for line in BufReader::new(reader).lines() {
        let Ok(line) = line else { break };
        if let Ok(answer) = serde_json::from_str::<Value>(&line) {
            waiting.lock().unwrap().retain(|id| *id != answer["id"]);
        }
        write_line(out, &line);
    }
    let unanswered: Vec<Value> = waiting.lock().unwrap().drain(..).collect();
    for id in unanswered {
        send(out, &reply(id, Ok(tools::failure(QUIT))));
    }
}

fn send(out: &Out, message: &Value) {
    write_line(out, &message.to_string());
}

fn write_line(out: &Out, line: &str) {
    let mut out = out.lock().unwrap();
    let _ = writeln!(out, "{line}");
    let _ = out.flush();
}

#[cfg(test)]
mod tests {
    use super::super::access::{Access, Act, See};
    use super::super::bridge::Bridge;
    use super::super::server::Server;
    use super::*;
    use crate::defaults::{remove_suite, test_suite};
    use std::os::unix::net::UnixListener;
    use std::time::Instant;

    struct Harness {
        relay: Relay,
        heard: Arc<Mutex<Vec<u8>>>,
        access: Arc<AccessStore>,
        suite: String,
        socket: PathBuf,
    }

    impl Harness {
        fn new(tag: &str, access: Access) -> Self {
            let suite = test_suite(&format!("relay-{tag}"));
            let store = Arc::new(AccessStore::load(Some(&suite)));
            store.set(access);
            let socket = std::env::temp_dir().join(format!("pp-{tag}-{}.sock", std::process::id()));
            let _ = std::fs::remove_file(&socket);
            let heard = Arc::new(Mutex::new(Vec::new()));
            let out: Out = heard.clone();
            Harness {
                relay: Relay::new(Arc::clone(&store), socket.clone(), out),
                heard,
                access: store,
                suite,
                socket,
            }
        }

        fn ask(&self, message: Value) -> Option<Value> {
            self.relay.handle(&message, &message.to_string())
        }

        fn names(&self) -> Vec<String> {
            self.ask(json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" }))
                .unwrap()["result"]["tools"]
                .as_array()
                .unwrap()
                .iter()
                .map(|tool| tool["name"].as_str().unwrap().to_owned())
                .collect()
        }

        fn call(&self, id: i64, tool: &str) -> Option<Value> {
            self.ask(json!({
                "jsonrpc": "2.0", "id": id, "method": "tools/call",
                "params": { "name": tool, "arguments": { "photos": ["a/b.jpg"] } }
            }))
        }

        fn hears(&self, needle: &str) -> Option<Value> {
            let deadline = Instant::now() + Duration::from_secs(5);
            while Instant::now() < deadline {
                let heard = String::from_utf8(self.heard.lock().unwrap().clone()).unwrap();
                if let Some(line) = heard.lines().find(|line| line.contains(needle)) {
                    return Some(serde_json::from_str(line).unwrap());
                }
                thread::sleep(Duration::from_millis(50));
            }
            None
        }
    }

    impl Drop for Harness {
        fn drop(&mut self) {
            let _ = std::fs::remove_file(&self.socket);
            remove_suite(&self.suite);
        }
    }

    fn seeing(see: See) -> Access {
        Access {
            see,
            ..Access::default()
        }
    }

    fn error_text(answer: &Value) -> &str {
        assert_eq!(answer["result"]["isError"], true, "{answer}");
        answer["result"]["content"][0]["text"].as_str().unwrap()
    }

    #[test]
    fn starting_up_and_listing_tools_need_no_photopipe() {
        let harness = Harness::new("init", seeing(See::Details));
        let answer = harness
            .ask(json!({
                "jsonrpc": "2.0", "id": "a", "method": "initialize",
                "params": { "protocolVersion": "2025-03-26" }
            }))
            .unwrap();
        assert_eq!(answer["id"], "a");
        assert_eq!(answer["result"]["protocolVersion"], "2025-03-26");
        assert!(harness.names().contains(&"list_photos".to_owned()));
        assert!(harness
            .ask(json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }))
            .is_none());
        assert_eq!(
            harness
                .ask(json!({ "jsonrpc": "2.0", "id": 2, "method": "nope" }))
                .unwrap()["error"]["code"],
            -32601
        );
    }

    #[test]
    fn only_the_tools_the_access_level_allows_are_listed() {
        let harness = Harness::new("levels", seeing(See::Off));
        assert!(harness.names().is_empty());
        harness.access.set(seeing(See::Details));
        assert!(harness.names().contains(&"faces".to_owned()));
        assert!(!harness.names().contains(&"describe".to_owned()));
        harness.access.set(seeing(See::Descriptions));
        assert!(harness.names().contains(&"describe".to_owned()));
        assert!(!harness.names().contains(&"look".to_owned()));
        harness.access.set(seeing(See::Pictures));
        assert!(harness.names().contains(&"look".to_owned()));
        assert!(!harness.names().contains(&"rate".to_owned()));
        let doing = |act| Access {
            see: See::Pictures,
            act,
        };
        harness.access.set(doing(Act::Cull));
        assert!(harness.names().contains(&"rate".to_owned()));
        assert!(!harness.names().contains(&"trash".to_owned()));
        harness.access.set(doing(Act::Everything));
        assert!(harness.names().contains(&"trash".to_owned()));
    }

    #[test]
    fn a_call_while_photopipe_is_closed_asks_for_it_to_be_opened() {
        let harness = Harness::new("closed", seeing(See::Pictures));
        let answer = harness.call(3, "look").unwrap();
        assert_eq!(answer["id"], 3);
        assert!(error_text(&answer).contains("not open"));
    }

    #[test]
    fn a_call_reaches_the_open_app_and_its_answer_comes_back() {
        let harness = Harness::new("open", seeing(See::Details));
        let bridge = Arc::new(Bridge::new(|_| Err("no window in tests".into())));
        let app = Server::new(Arc::clone(&harness.access), bridge);
        app.listen(&harness.socket).unwrap();
        assert!(
            app.listen(&harness.socket).is_err(),
            "a second Photopipe must not take over a live socket"
        );
        assert!(harness.call(4, "look").is_none());
        let answer = harness.hears(r#""id":4"#).expect("the app answered");
        assert!(error_text(&answer).contains("Settings"));

        harness.access.set(Access {
            see: See::Pictures,
            act: Act::Cull,
        });
        assert!(harness.call(5, "trash").is_none());
        let answer = harness.hears(r#""id":5"#).expect("the app answered");
        assert!(error_text(&answer).contains("do everything"));
    }

    #[test]
    fn a_call_cut_off_by_photopipe_quitting_still_gets_an_answer() {
        let harness = Harness::new("quit", seeing(See::Pictures));
        let listener = UnixListener::bind(&harness.socket).unwrap();
        let app = thread::spawn(move || {
            let (stream, _) = listener.accept().unwrap();
            BufReader::new(stream).lines().next();
        });
        assert!(harness.call(5, "look").is_none());
        app.join().unwrap();
        let answer = harness.hears(r#""id":5"#).expect("the relay answered");
        assert!(error_text(&answer).contains("closed before it answered"));

        std::fs::remove_file(&harness.socket).unwrap();
        assert!(error_text(&harness.call(6, "look").unwrap()).contains("not open"));
    }

    #[test]
    fn a_change_in_access_is_announced_without_photopipe() {
        let harness = Harness::new("announce", seeing(See::Off));
        harness.relay.announce_access_changes();
        AccessStore::load(Some(&harness.suite)).set(seeing(See::Details));
        assert!(harness.hears("notifications/tools/list_changed").is_some());
    }
}
