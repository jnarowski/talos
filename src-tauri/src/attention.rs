//! Aggregates "needs attention" signals from every widget on every display, with snooze and
//! acknowledge, and decides when to send a notification (only on a transition into alert).

use std::collections::HashMap;

use serde::Deserialize;

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Level {
    Ok,
    Warn,
    Alert,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Item {
    pub widget_id: String,
    pub title: String,
    pub level: Level,
    pub message: String,
}

#[derive(Default)]
pub struct Attention {
    items: HashMap<String, Item>,
    /// widget id → unix-ms until which it is silenced.
    snoozed: HashMap<String, u64>,
    /// widget id → level that was acknowledged; cleared when the level changes.
    acked: HashMap<String, Level>,
}

impl Attention {
    fn silenced(&self, id: &str, level: Level, now: u64) -> bool {
        self.snoozed.get(id).is_some_and(|&until| until > now) || self.acked.get(id) == Some(&level)
    }

    /// Record a widget's current level. Returns the item if this report should notify:
    /// it just became `alert` and isn't snoozed.
    pub fn report(&mut self, item: Item, now: u64) -> Option<Item> {
        let id = item.widget_id.clone();
        let prev = self.items.get(&id).map(|i| i.level).unwrap_or(Level::Ok);
        if self.acked.get(&id).is_some_and(|&l| l != item.level) {
            self.acked.remove(&id);
        }
        if item.level == Level::Ok {
            // Snoozes run out on their own (a widget moving between monitors briefly reports ok).
            self.items.remove(&id);
            return None;
        }
        let notify = item.level == Level::Alert && prev != Level::Alert && !self.silenced(&id, item.level, now);
        self.items.insert(id, item.clone());
        notify.then_some(item)
    }

    pub fn remove(&mut self, id: &str) {
        self.items.remove(id);
        self.snoozed.remove(id);
        self.acked.remove(id);
    }

    pub fn snooze(&mut self, id: &str, until: u64) {
        self.snoozed.insert(id.to_string(), until);
    }

    pub fn ack(&mut self, id: &str) {
        if let Some(i) = self.items.get(id) {
            self.acked.insert(id.to_string(), i.level);
        }
    }

    /// Items currently needing attention (not snoozed/acked), most severe first.
    pub fn active(&self, now: u64) -> Vec<Item> {
        let mut v: Vec<Item> = self
            .items
            .values()
            .filter(|i| !self.silenced(&i.widget_id, i.level, now))
            .cloned()
            .collect();
        v.sort_by(|a, b| b.level.cmp(&a.level).then(a.title.cmp(&b.title)));
        v
    }

    pub fn highest(&self, now: u64) -> Level {
        self.active(now).first().map(|i| i.level).unwrap_or(Level::Ok)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(id: &str, level: Level) -> Item {
        Item { widget_id: id.into(), title: id.into(), level, message: String::new() }
    }

    #[test]
    fn notifies_once_on_transition_into_alert() {
        let mut a = Attention::default();
        assert!(a.report(item("s", Level::Warn), 0).is_none());
        assert!(a.report(item("s", Level::Alert), 0).is_some());
        assert!(a.report(item("s", Level::Alert), 1).is_none(), "no repeat while still alert");
        a.report(item("s", Level::Ok), 2);
        assert!(a.report(item("s", Level::Alert), 3).is_some(), "re-alert after recovery");
    }

    #[test]
    fn aggregates_most_severe_first() {
        let mut a = Attention::default();
        a.report(item("b", Level::Warn), 0);
        a.report(item("a", Level::Alert), 0);
        assert_eq!(a.highest(0), Level::Alert);
        assert_eq!(a.active(0).iter().map(|i| i.widget_id.as_str()).collect::<Vec<_>>(), ["a", "b"]);
        a.report(item("a", Level::Ok), 0);
        assert_eq!(a.highest(0), Level::Warn);
    }

    #[test]
    fn snooze_hides_until_expiry_and_suppresses_notification() {
        let mut a = Attention::default();
        a.report(item("s", Level::Warn), 0);
        a.snooze("s", 100);
        assert!(a.active(50).is_empty());
        assert!(a.report(item("s", Level::Alert), 50).is_none());
        assert_eq!(a.active(150).len(), 1);
    }

    #[test]
    fn ack_hides_until_level_changes() {
        let mut a = Attention::default();
        a.report(item("s", Level::Warn), 0);
        a.ack("s");
        assert!(a.active(0).is_empty());
        assert!(a.report(item("s", Level::Alert), 1).is_some(), "escalation breaks through ack");
        assert_eq!(a.active(1).len(), 1);
    }
}
