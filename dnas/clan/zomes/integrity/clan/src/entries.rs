use hdi::prelude::*;

pub const MAX_NAME: usize = 40;
pub const MIN_TAG: usize = 2;
pub const MAX_TAG: usize = 5;
pub const MAX_ABOUT: usize = 200;
pub const MAX_NICKNAME: usize = 40;
pub const MAX_MESSAGE: usize = 500;

/// Whether the members still meet in this network.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ClanStatus {
    Open,
    /// The clan goes on in a new network. The leader sends the way there to each member.
    Moved,
    Disbanded,
}

/// What the leader says about the clan. The newest one counts.
#[hdk_entry_helper]
#[derive(Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ClanInfo {
    pub name: String,
    pub tag: String,
    pub about: String,
    pub status: ClanStatus,
}

/// Who I am to the other members. The newest one of each member counts.
#[hdk_entry_helper]
#[derive(Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Member {
    pub nickname: String,
    /// The member's key in the public lobby, where invitations to matches travel.
    pub lobby_key: AgentPubKey,
    /// How the member got in. None for the leader.
    pub admission: Option<Admission>,
}

/// The leader lets a member admit others. The signature goes into their admissions.
#[hdk_entry_helper]
#[derive(Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Officer {
    pub officer: AgentPubKey,
    pub signature: Signature,
}

/// What a member wrote in the chat of the clan.
#[hdk_entry_helper]
#[derive(Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Message {
    pub text: String,
    /// Who wrote it, in their own words. Only readers who no longer find the author
    /// on the list of members rely on it.
    pub nickname: String,
    pub lobby_key: AgentPubKey,
}

/// Lets one key into the clan. It is the membrane proof of whoever joins.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq, SerializedBytes)]
#[serde(rename_all = "camelCase")]
pub struct Admission {
    pub member: AgentPubKey,
    /// The key in the lobby that the member answered the invitation with.
    pub lobby_key: AgentPubKey,
    pub admitted_by: AgentPubKey,
    /// The leader's signature that made `admitted_by` an officer. None if it is the leader.
    pub officer_signature: Option<Signature>,
    pub signature: Signature,
}

/// What is signed. Every clan uses fresh keys, so a signature is worth nothing in another one.
#[derive(Serialize, Deserialize, Debug, Clone, SerializedBytes)]
#[serde(rename_all = "camelCase")]
pub enum Statement {
    Officer {
        officer: AgentPubKey,
    },
    Admitted {
        member: AgentPubKey,
        lobby_key: AgentPubKey,
    },
}

fn length(text: &str) -> usize {
    text.trim().chars().count()
}

/// The first rule that the description of a clan breaks, if any.
pub fn info_problem(info: &ClanInfo) -> Option<&'static str> {
    if !(1..=MAX_NAME).contains(&length(&info.name)) || info.name.chars().count() > MAX_NAME {
        return Some("a clan needs a name of 1 to 40 characters");
    }
    let tag = info.tag.chars().count();
    if !(MIN_TAG..=MAX_TAG).contains(&tag) || !info.tag.chars().all(char::is_alphanumeric) {
        return Some("the tag of a clan has 2 to 5 letters or digits");
    }
    if info.about.chars().count() > MAX_ABOUT {
        return Some("the text about a clan is too long");
    }
    None
}

pub fn nickname_problem(nickname: &str) -> Option<&'static str> {
    let fits = length(nickname) > 0 && nickname.chars().count() <= MAX_NICKNAME;
    (!fits).then_some("a member needs a nickname of 1 to 40 characters")
}

pub fn message_problem(message: &Message) -> Option<&'static str> {
    if length(&message.text) == 0 || message.text.chars().count() > MAX_MESSAGE {
        return Some("a message has 1 to 500 characters");
    }
    nickname_problem(&message.nickname)
}

/// Why this admission does not let `agent` in, if it does not. `signed` checks a signature.
pub fn admission_problem(
    admission: &Admission,
    agent: &AgentPubKey,
    leader: &AgentPubKey,
    signed: impl Fn(&AgentPubKey, &Signature, Statement) -> ExternResult<bool>,
) -> ExternResult<Option<&'static str>> {
    if &admission.member != agent {
        return Ok(Some("the admission is for somebody else"));
    }
    let by = &admission.admitted_by;
    if by != leader {
        let Some(signature) = &admission.officer_signature else {
            return Ok(Some("only the leader and officers admit members"));
        };
        let appointment = Statement::Officer {
            officer: by.clone(),
        };
        if !signed(leader, signature, appointment)? {
            return Ok(Some("the leader did not make this member an officer"));
        }
    }
    let statement = Statement::Admitted {
        member: agent.clone(),
        lobby_key: admission.lobby_key.clone(),
    };
    if !signed(by, &admission.signature, statement)? {
        return Ok(Some("the admission is not signed by whom it names"));
    }
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key(byte: u8) -> AgentPubKey {
        AgentPubKey::from_raw_32(vec![byte; 32])
    }

    /// Signs so that the test can tell who signed: the first byte is the signer's.
    fn signature(by: u8) -> Signature {
        Signature([by; 64])
    }

    fn signed(by: &AgentPubKey, signature: &Signature, _: Statement) -> ExternResult<bool> {
        Ok(by.get_raw_32()[0] == signature.0[0])
    }

    const LEADER: u8 = 1;
    const OFFICER: u8 = 2;
    const NEW: u8 = 3;

    fn admission(by: u8, officer_signature: Option<Signature>) -> Admission {
        Admission {
            member: key(NEW),
            lobby_key: key(9),
            admitted_by: key(by),
            officer_signature,
            signature: signature(by),
        }
    }

    fn problem(admission: &Admission) -> Option<&'static str> {
        admission_problem(admission, &key(NEW), &key(LEADER), signed).unwrap()
    }

    #[test]
    fn the_leader_and_officers_admit() {
        assert_eq!(problem(&admission(LEADER, None)), None);
        assert_eq!(problem(&admission(OFFICER, Some(signature(LEADER)))), None);
    }

    #[test]
    fn nobody_else_admits() {
        assert!(problem(&admission(OFFICER, None)).is_some());
        // An officer cannot make another one.
        assert!(problem(&admission(5, Some(signature(OFFICER)))).is_some());
        let mut forged = admission(LEADER, None);
        forged.signature = signature(NEW);
        assert!(problem(&forged).is_some());
        let mut others = admission(LEADER, None);
        others.member = key(7);
        assert!(problem(&others).is_some());
    }

    #[test]
    fn checks_the_texts() {
        let info = |name: &str, tag: &str, about: &str| ClanInfo {
            name: name.into(),
            tag: tag.into(),
            about: about.into(),
            status: ClanStatus::Open,
        };
        assert_eq!(info_problem(&info("Night Owls", "OWL", "")), None);
        assert!(info_problem(&info("  ", "OWL", "")).is_some());
        assert!(info_problem(&info(&"x".repeat(41), "OWL", "")).is_some());
        assert!(info_problem(&info("Night Owls", "O", "")).is_some());
        assert!(info_problem(&info("Night Owls", "OWLETS", "")).is_some());
        assert!(info_problem(&info("Night Owls", "O]L", "")).is_some());
        assert!(info_problem(&info("Night Owls", "OWL", &"x".repeat(201))).is_some());
        assert_eq!(nickname_problem("Rowan"), None);
        assert!(nickname_problem(" ").is_some());
        assert!(nickname_problem(&"x".repeat(41)).is_some());
        let message = |text: &str, nickname: &str| Message {
            text: text.into(),
            nickname: nickname.into(),
            lobby_key: key(9),
        };
        assert_eq!(message_problem(&message("gg", "Rowan")), None);
        assert_eq!(message_problem(&message(&"é".repeat(500), "Rowan")), None);
        assert!(message_problem(&message(" \n ", "Rowan")).is_some());
        assert!(message_problem(&message(&"x".repeat(501), "Rowan")).is_some());
        assert!(message_problem(&message("gg", "")).is_some());
    }
}
