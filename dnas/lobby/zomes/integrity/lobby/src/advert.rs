use hdi::prelude::*;

pub const MAX_NICKNAME: usize = 40;
pub const MAX_NOTE: usize = 200;
pub const MAX_GAME_FIELD: usize = 300;
pub const MAX_PLAYERS: u8 = 63;
const HOUR: i64 = 60 * 60 * 1_000_000;
/// How far ahead a game can be planned.
pub const MAX_START_AHEAD: i64 = 7 * 24 * HOUR;
/// How long an advert may outlast its start, or its posting when it starts at once.
pub const MAX_OPEN_AFTER_START: i64 = 3 * HOUR;
/// Clocks differ, and the author sets the timestamp a moment after the UI filled in the advert.
const CLOCK_SKEW: i64 = HOUR / 12;

/// Which game of a tool list. All three fields together name it, as in the store.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GameRef {
    pub tool_list_url: String,
    pub tool_id: String,
    pub version_branch: String,
}

/// "I want to play this, and I need this many others."
#[hdk_entry_helper]
#[derive(Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Advert {
    pub game: GameRef,
    pub nickname: String,
    pub note: String,
    /// How many others are wanted.
    pub players: u8,
    /// None: right now.
    pub starts_at: Option<Timestamp>,
    pub expires_at: Timestamp,
}

/// The first rule that the advert breaks, if any.
pub fn advert_problem(advert: &Advert, posted_at: Timestamp) -> Option<&'static str> {
    let posted = posted_at.as_micros();
    let start = advert.starts_at.map_or(posted, |t| t.as_micros());
    let expires = advert.expires_at.as_micros();
    let game = [
        &advert.game.tool_list_url,
        &advert.game.tool_id,
        &advert.game.version_branch,
    ];
    if game.iter().any(|f| f.is_empty() || f.len() > MAX_GAME_FIELD) {
        return Some("an advert must name a game");
    }
    let nickname = advert.nickname.trim().chars().count();
    if nickname == 0 || nickname > MAX_NICKNAME {
        return Some("an advert needs a nickname of 1 to 40 characters");
    }
    if advert.note.chars().count() > MAX_NOTE {
        return Some("the note of an advert is too long");
    }
    if advert.players == 0 || advert.players > MAX_PLAYERS {
        return Some("an advert must look for 1 to 63 players");
    }
    if start > posted.saturating_add(MAX_START_AHEAD + CLOCK_SKEW) {
        return Some("a game can be planned at most 7 days ahead");
    }
    if expires <= posted {
        return Some("an advert must expire after it is posted");
    }
    if expires > start.max(posted).saturating_add(MAX_OPEN_AFTER_START + CLOCK_SKEW) {
        return Some("an advert must close within 3 hours of the start");
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: i64 = 1_800_000_000_000_000;

    fn advert() -> Advert {
        Advert {
            game: GameRef {
                tool_list_url: "https://example.org/tools.json".into(),
                tool_id: "salvo".into(),
                version_branch: "1.0".into(),
            },
            nickname: "Rowan".into(),
            note: "beginners welcome".into(),
            players: 1,
            starts_at: None,
            expires_at: Timestamp::from_micros(NOW + HOUR),
        }
    }

    fn problem(change: impl FnOnce(&mut Advert)) -> Option<&'static str> {
        let mut a = advert();
        change(&mut a);
        advert_problem(&a, Timestamp::from_micros(NOW))
    }

    #[test]
    fn accepts_a_game_now_and_a_planned_game() {
        assert_eq!(problem(|_| {}), None);
        assert_eq!(
            problem(|a| {
                a.starts_at = Some(Timestamp::from_micros(NOW + 6 * 24 * HOUR));
                a.expires_at = Timestamp::from_micros(NOW + 6 * 24 * HOUR + HOUR);
            }),
            None
        );
    }

    #[test]
    fn refuses_adverts_that_would_stay_too_long() {
        assert!(problem(|a| a.expires_at = Timestamp::from_micros(NOW)).is_some());
        assert!(problem(|a| a.expires_at = Timestamp::from_micros(NOW + 4 * HOUR)).is_some());
        assert!(problem(|a| {
            a.starts_at = Some(Timestamp::from_micros(NOW + 8 * 24 * HOUR));
            a.expires_at = Timestamp::from_micros(NOW + 8 * 24 * HOUR + HOUR);
        })
        .is_some());
        // A start in the past gives no extra time, and extreme values do not overflow.
        assert!(problem(|a| {
            a.starts_at = Some(Timestamp::from_micros(i64::MAX));
            a.expires_at = Timestamp::from_micros(i64::MAX);
        })
        .is_some());
    }

    #[test]
    fn refuses_missing_and_oversized_texts() {
        assert!(problem(|a| a.nickname = "  ".into()).is_some());
        assert!(problem(|a| a.nickname = "x".repeat(41)).is_some());
        assert!(problem(|a| a.note = "x".repeat(201)).is_some());
        assert!(problem(|a| a.game.tool_id = String::new()).is_some());
        assert!(problem(|a| a.players = 0).is_some());
        assert!(problem(|a| a.players = 64).is_some());
    }
}
