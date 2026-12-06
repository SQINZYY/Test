//! The break reminder: counts active browsing time and asks for a pause when it reaches the chosen length.
//! Same rules as the Android and C# versions: time away from the computer (5 minutes) counts as a break.

pub const AWAY_RESET_MS: u64 = 5 * 60_000;
pub const SNOOZE_MINUTES: u64 = 10;

#[derive(Default)]
pub struct BreakTimer {
    active_ms: u64,
    away_ms: u64,
    due: bool,
}

impl BreakTimer {
    pub fn is_due(&self) -> bool {
        self.due
    }

    /// Adds `step_ms` of present or absent time. Returns true when `is_due` changed.
    pub fn tick(&mut self, step_ms: u64, present: bool, minutes: u32) -> bool {
        let was_due = self.due;
        if present {
            self.active_ms += step_ms;
            self.away_ms = 0;
        } else {
            self.away_ms += step_ms;
            if self.away_ms >= AWAY_RESET_MS {
                self.active_ms = 0;
                self.due = false;
            }
        }
        if minutes == 0 {
            self.due = false;
        } else if !self.due && self.active_ms >= minutes as u64 * 60_000 {
            self.due = true;
        }
        self.due != was_due
    }

    /// The user took the break (or dismissed the reminder).
    pub fn reset(&mut self) {
        self.active_ms = 0;
        self.due = false;
    }

    /// Ask again in 10 minutes.
    pub fn snooze(&mut self, minutes: u32) {
        self.active_ms = (minutes as u64).saturating_sub(SNOOZE_MINUTES) * 60_000;
        self.due = false;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const MIN: u64 = 60_000;

    fn run(t: &mut BreakTimer, minutes_present: u64, present: bool, setting: u32) -> bool {
        let mut changed = false;
        for _ in 0..minutes_present * 2 {
            changed |= t.tick(MIN / 2, present, setting);
        }
        changed
    }

    #[test]
    fn reminds_after_active_time() {
        let mut t = BreakTimer::default();
        assert!(!run(&mut t, 44, true, 45));
        assert!(!t.is_due());
        assert!(run(&mut t, 1, true, 45));
        assert!(t.is_due());
    }

    #[test]
    fn short_absence_keeps_count_long_absence_resets() {
        let mut t = BreakTimer::default();
        run(&mut t, 40, true, 45);
        run(&mut t, 4, false, 45);
        run(&mut t, 5, true, 45);
        assert!(t.is_due(), "4 minutes away is not a break");
        let mut t = BreakTimer::default();
        run(&mut t, 40, true, 45);
        run(&mut t, 5, false, 45);
        run(&mut t, 5, true, 45);
        assert!(!t.is_due(), "5 minutes away is a break");
    }

    #[test]
    fn away_clears_a_due_reminder() {
        let mut t = BreakTimer::default();
        run(&mut t, 20, true, 20);
        assert!(t.is_due());
        assert!(run(&mut t, 5, false, 20));
        assert!(!t.is_due());
    }

    #[test]
    fn snooze_and_reset() {
        let mut t = BreakTimer::default();
        run(&mut t, 30, true, 30);
        t.snooze(30);
        assert!(!t.is_due());
        run(&mut t, 9, true, 30);
        assert!(!t.is_due());
        run(&mut t, 1, true, 30);
        assert!(t.is_due(), "asks again 10 minutes after snoozing");
        t.reset();
        run(&mut t, 29, true, 30);
        assert!(!t.is_due());
    }

    #[test]
    fn off_never_reminds() {
        let mut t = BreakTimer::default();
        run(&mut t, 600, true, 0);
        assert!(!t.is_due());
    }
}
