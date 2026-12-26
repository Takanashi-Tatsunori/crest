//! When the mode thread (input.rs `poll`) may ask the input method in front for its mode, kept free of Windows' API so it is tested
//! on any machine. Asking means a message sent to another app's IME window from Crest's thread, and Microsoft documents that such
//! a message, taken while the input method is in the middle of a key (it reads messages inside `TranslateMessage`), can re-enter
//! it and leave it broken: "IME crashes when processing a window message sent from another thread", Microsoft Learn,
//! troubleshoot/windows/win32/ime-crash-processing-cross-thread-sent-message. So the mode is read only once the user's input has
//! been quiet for `QUIET_MS`, and once per quiet spell: again only after new input, another window in front, or a nudge (a new
//! language, the page's first read). A read the app did not answer is tried again `RETRY_MS` later at the soonest, since a
//! message that timed out still waits in that app's queue.

/// How long the keyboard and mouse must have been still before the mode is read.
pub(super) const QUIET_MS: u32 = 1_000;
/// How soon a read the app did not answer may be tried again.
pub(super) const RETRY_MS: u64 = 1_000;

/// What the mode thread remembers between its looks.
#[derive(Debug)]
pub(super) struct Gate {
    /// The last input's stamp (`GetLastInputInfo`) seen at the last look.
    stamp: Option<u32>,
    /// The window in front at the last look.
    front: isize,
    /// Something may have changed the mode since the last read that answered.
    pending: bool,
    /// When (ms on the caller's clock) the last read that went unanswered was made.
    failed_at: Option<u64>,
}

impl Default for Gate {
    /// The first look reads the mode (once input is quiet).
    fn default() -> Self {
        Self { stamp: None, front: 0, pending: true, failed_at: None }
    }
}

impl Gate {
    /// One look: the last input's `stamp`, the window in `front`, and whether the mode thread was `nudged`. New input, another
    /// window or a nudge make the mode worth reading again.
    pub(super) fn saw(&mut self, stamp: u32, front: isize, nudged: bool) {
        if self.stamp != Some(stamp) || self.front != front || nudged {
            self.pending = true;
        }
        self.stamp = Some(stamp);
        self.front = front;
    }

    /// Whether the mode may be read now: worth reading, input quiet for `QUIET_MS` (`idle_ms` since the last input), and no
    /// unanswered read within `RETRY_MS` of `now`.
    pub(super) fn may_read(&self, idle_ms: u32, now: u64) -> bool {
        self.pending && idle_ms >= QUIET_MS && self.failed_at.is_none_or(|at| now.saturating_sub(at) >= RETRY_MS)
    }

    /// A read was made at `now`; `answered` when the app gave its mode.
    pub(super) fn read(&mut self, answered: bool, now: u64) {
        if answered {
            self.pending = false;
            self.failed_at = None;
        } else {
            self.failed_at = Some(now);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_first_read_waits_for_quiet_input() {
        let mut g = Gate::default();
        g.saw(100, 1, false);
        assert!(!g.may_read(0, 0));
        assert!(!g.may_read(QUIET_MS - 1, 0));
        assert!(g.may_read(QUIET_MS, 0));
    }

    #[test]
    fn typing_holds_the_read_back() {
        let mut g = Gate::default();
        // A key every 150 ms: the input is never quiet long enough, so no read is made while the user types.
        for i in 0..20u32 {
            g.saw(1_000 + i * 150, 1, false);
            assert!(!g.may_read(150, u64::from(i) * 150));
        }
    }

    #[test]
    fn one_read_per_quiet_spell() {
        let mut g = Gate::default();
        g.saw(100, 1, false);
        assert!(g.may_read(1_200, 1_300));
        g.read(true, 1_300);
        // The same stamp and window: nothing new, so no more messages however long the quiet lasts.
        for t in 0..50u64 {
            g.saw(100, 1, false);
            assert!(!g.may_read(1_400 + t as u32 * 200, 1_500 + t * 200));
        }
    }

    #[test]
    fn new_input_another_window_or_a_nudge_read_again() {
        let mut g = Gate::default();
        g.saw(100, 1, false);
        g.read(true, 2_000);
        g.saw(5_000, 1, false); // Hankaku/Zenkaku pressed
        assert!(!g.may_read(10, 5_010));
        assert!(g.may_read(QUIET_MS, 6_000));
        g.read(true, 6_000);
        g.saw(5_000, 2, false); // another window in front
        assert!(g.may_read(QUIET_MS, 7_000));
        g.read(true, 7_000);
        g.saw(5_000, 2, true); // a new language
        assert!(g.may_read(QUIET_MS, 8_000));
    }

    #[test]
    fn an_unanswered_read_waits_before_it_is_tried_again() {
        let mut g = Gate::default();
        g.saw(100, 1, false);
        g.read(false, 2_000);
        g.saw(100, 1, false);
        assert!(!g.may_read(5_000, 2_200));
        assert!(!g.may_read(5_000, 2_999));
        assert!(g.may_read(5_000, 3_000));
        g.read(true, 3_000);
        assert!(!g.may_read(5_000, 3_200));
    }
}
