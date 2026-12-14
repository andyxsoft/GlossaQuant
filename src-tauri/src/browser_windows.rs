//! Local window registry. Session credentials and launch tickets never enter an Agent response.
use super::*;
use crate::agent_control::AgentControl;

#[derive(Default)]
pub(super) struct Windows {
    pages: Vec<Page>,
    launches: VecDeque<Launch>,
}

struct Page {
    session: String,
    screen: u8,
    foreground: bool,
}

struct Launch {
    id: String,
    requested: u8,
    screen: u8,
    source: String,
    permission: Option<Uuid>,
    ticket: Option<String>,
    destination: Option<String>,
    reused: bool,
    registered: bool,
    expires: Instant,
}

impl Windows {
    pub(super) fn redeemed(&mut self, ticket: &str, session: &str) {
        if let Some(item) = self
            .launches
            .iter_mut()
            .find(|l| l.ticket.as_deref() == Some(ticket))
        {
            item.destination = Some(session.into());
            item.ticket = None;
        }
    }

    fn prune(&mut self, access: &BrowserAccess) {
        self.pages.retain(|p| access.connected(&p.session));
        let now = Instant::now();
        self.launches
            .retain(|l| l.expires > now || l.destination.is_some());
        while self.launches.len() > 128 {
            self.launches.pop_front();
        }
    }

    fn occupied(&self, screen: u8) -> bool {
        self.pages.iter().any(|p| p.screen == screen)
            || self.launches.iter().any(|l| {
                l.screen == screen && !l.reused && l.expires > Instant::now() && !l.registered
            })
    }

    fn status(&self, sender: &str, id: &str) -> Value {
        let Some(launch) = self.launches.iter().find(|l| l.id == id) else {
            return Value::Null;
        };
        let screen = launch.screen;
        let dest = self
            .pages
            .iter()
            .find(|p| Some(&p.session) == launch.destination.as_ref() && p.screen == screen);
        json!({ "request_id":id, "screen":screen, "reused":launch.reused,
            "ready":dest.is_some(), "foreground":dest.is_some_and(|p| p.foreground),
            "authorized":dest.is_some_and(|p| p.session == sender),
            "expired":launch.expires <= Instant::now() && dest.is_none() })
    }

    fn command(
        &mut self,
        service: &BrowserService,
        session: &str,
        command: &str,
        args: &Map<String, Value>,
    ) -> std::result::Result<Value, String> {
        let control = service.app.state::<AgentControl>();
        self.prune(&service.access);
        if command == "register_workbench_screen" {
            let screen = args
                .get("screen")
                .and_then(Value::as_u64)
                .filter(|s| (1..=4).contains(s))
                .ok_or("无效屏号")? as u8;
            let foreground = args
                .get("foreground")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            if let Some(page) = self.pages.iter_mut().find(|p| p.session == session) {
                if page.screen != screen {
                    return Err("屏号已变化".into());
                }
                page.foreground = foreground;
            } else {
                self.pages.push(Page {
                    session: session.into(),
                    screen,
                    foreground,
                });
            }
            let unique = self.pages.iter().filter(|p| p.screen == screen).count() == 1;
            let mut launch_id = None;
            let mut transferred = false;
            let mut pending = false;
            if let Some(launch) = self.launches.iter_mut().find(|l| {
                !l.reused
                    && l.screen == screen
                    && l.destination.as_deref() == Some(session)
                    && l.expires > Instant::now()
            }) {
                launch.registered = true;
                launch_id = Some(launch.id.clone());
                if unique {
                    if let Some(permission) = launch.permission {
                        match control.transfer_browser(&launch.source, permission, session) {
                            None => pending = true,
                            Some(granted) => {
                                launch.permission = None;
                                transferred = granted;
                            }
                        }
                    }
                } else {
                    launch.permission = None;
                }
            }
            return Ok(
                json!({"launch": launch_id, "pending": pending, "transferred": transferred,
                "authorized": control.browser_grant(session).is_some()}),
            );
        }
        let (grant_id, auto) = control
            .browser_grant(session)
            .ok_or("请在当前页开启本机控制。")?;
        let id = args.get("request_id").and_then(Value::as_str).unwrap_or("");
        if command == "workbench_screen_status" {
            return Ok(
                json!({ "screens": (1..=4u8).map(|screen| json!({"screen":screen,
                "occupied":self.occupied(screen), "multiple":self.pages.iter().filter(|p|p.screen==screen).count()>1
            })).collect::<Vec<_>>(), "window_request":self.status(session,id), "follow_new_windows":auto }),
            );
        }
        if id.is_empty() || id.len() > 128 {
            return Err("开窗编号无效".into());
        }
        let requested = match args.get("screen") {
            Some(n) if n == "next" => 0,
            Some(n) => n
                .as_u64()
                .filter(|n| (1..=4).contains(n))
                .ok_or("屏号无效")? as u8,
            None => return Err("缺少屏号".into()),
        };
        if let Some(previous) = self.launches.iter().find(|l| l.id == id) {
            if requested != previous.requested {
                return Err("开窗编号冲突".into());
            }
            return Ok(json!({"result": self.status(session,id)}));
        }
        let screen = if requested == 0 {
            let Some(s) = (1..=4u8).find(|n| !self.occupied(*n)) else {
                return Ok(json!({"blocked":"screens_full"}));
            };
            s
        } else {
            requested
        };
        let mut matches = self.pages.iter().filter(|p| p.screen == screen);
        let destination = matches.next().map(|p| p.session.clone());
        if matches.next().is_some() {
            return Ok(json!({"blocked":"ambiguous_screen"}));
        }
        if destination.is_none() && self.occupied(screen) {
            return Ok(json!({"blocked":"opening"}));
        }
        let ticket = destination.is_none().then(|| service.access.issue_ticket());
        if let Some(target) = &destination {
            emit_session_event(
                &service.app,
                target.clone(),
                "workbench-request-focus",
                json!({}),
            );
        }
        self.launches.push_back(Launch {
            id: id.into(),
            requested,
            screen,
            source: session.into(),
            permission: auto.then_some(grant_id),
            ticket: ticket.clone(),
            reused: destination.is_some(),
            registered: false,
            destination,
            expires: Instant::now() + TICKET_LIFETIME,
        });
        Ok(json!({ "ticket":ticket, "result":self.status(session,id) }))
    }
}

pub(super) fn handle(
    service: &BrowserService,
    session: &str,
    command: &str,
    args: &Map<String, Value>,
) -> std::result::Result<Value, String> {
    service
        .access
        .windows
        .lock()
        .map_err(|_| "无法读取屏幕状态")?
        .command(service, session, command, args)
}
