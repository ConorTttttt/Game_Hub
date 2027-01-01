//! The rules of a clan. Each clan is a network of its own.
//!
//! The leader is named in the DNA's properties. Everybody else needs an admission that
//! the leader or an officer signed, so knowing the network seed is not enough to take
//! part. Nothing here takes a member out again: for that the clan moves to a new
//! network, so that whoever was removed cannot see what happens next.

pub mod entries;
pub use entries::*;

use hdi::prelude::*;

#[derive(Clone, Serialize, Deserialize, Debug, SerializedBytes)]
pub struct ClanProperties {
    pub leader: AgentPubKeyB64,
}

#[derive(Serialize, Deserialize)]
#[serde(tag = "type")]
#[hdk_entry_types]
#[unit_enum(UnitEntryTypes)]
pub enum EntryTypes {
    ClanInfo(ClanInfo),
    Member(Member),
    Officer(Officer),
    Message(Message),
}

#[derive(Serialize, Deserialize)]
#[hdk_link_types]
pub enum LinkTypes {
    ToInfo,
    /// Taken back by a member who leaves.
    ToMember,
    ToOfficer,
    /// Taken back by its author to remove the message.
    ToMessage,
}

pub fn leader() -> ExternResult<AgentPubKey> {
    let properties = dna_info()?.modifiers.properties;
    let ClanProperties { leader } = ClanProperties::try_from(properties)
        .map_err(|e| wasm_error!(WasmErrorInner::Guest(format!("no leader is set: {e}"))))?;
    Ok(leader.into())
}

fn verdict(problem: Option<&str>) -> ExternResult<ValidateCallbackResult> {
    Ok(match problem {
        Some(problem) => ValidateCallbackResult::Invalid(problem.into()),
        None => ValidateCallbackResult::Valid,
    })
}

fn check_admission(
    admission: &Admission,
    agent: &AgentPubKey,
) -> ExternResult<Option<&'static str>> {
    admission_problem(admission, agent, &leader()?, |key, signature, statement| {
        verify_signature(key.clone(), signature.clone(), statement)
    })
}

fn validate_join(
    agent: &AgentPubKey,
    proof: &Option<MembraneProof>,
) -> ExternResult<ValidateCallbackResult> {
    if agent == &leader()? {
        return verdict(None);
    }
    let Some(proof) = proof else {
        return verdict(Some("a clan is only open to those who were admitted"));
    };
    match Admission::try_from((**proof).clone()) {
        Ok(admission) => verdict(check_admission(&admission, agent)?),
        Err(_) => verdict(Some("the admission cannot be read")),
    }
}

#[hdk_extern]
pub fn genesis_self_check(data: GenesisSelfCheckData) -> ExternResult<ValidateCallbackResult> {
    validate_join(&data.agent_key, &data.membrane_proof)
}

fn validate_create_agent(
    agent: &AgentPubKey,
    previous: Option<&ActionHash>,
) -> ExternResult<ValidateCallbackResult> {
    let Some(previous) = previous else {
        return verdict(Some("an agent key must follow a membrane proof"));
    };
    match &must_get_action(previous.clone())?.action().data {
        ActionData::AgentValidationPkg(AgentValidationPkgData { membrane_proof }) => {
            validate_join(agent, membrane_proof)
        }
        _ => verdict(Some("an agent key must follow a membrane proof")),
    }
}

fn only_leader(author: &AgentPubKey) -> ExternResult<Option<&'static str>> {
    Ok((author != &leader()?).then_some("only the leader may do this"))
}

fn member_problem(member: &Member, author: &AgentPubKey) -> ExternResult<Option<&'static str>> {
    if let Some(problem) = nickname_problem(&member.nickname) {
        return Ok(Some(problem));
    }
    let Some(admission) = &member.admission else {
        return only_leader(author);
    };
    if admission.lobby_key != member.lobby_key {
        return Ok(Some("a member cannot use the lobby key of somebody else"));
    }
    check_admission(admission, author)
}

fn validate_entry(
    entry: &EntryTypes,
    author: &AgentPubKey,
) -> ExternResult<ValidateCallbackResult> {
    verdict(match entry {
        EntryTypes::ClanInfo(info) => only_leader(author)?.or(info_problem(info)),
        EntryTypes::Officer(_) => only_leader(author)?,
        EntryTypes::Member(member) => member_problem(member, author)?,
        EntryTypes::Message(message) => message_problem(message),
    })
}

/// Readers check that the target is by the author of the link, because it may arrive later.
fn validate_create_link(
    link_type: LinkTypes,
    author: &AgentPubKey,
    target: &AnyLinkableHash,
) -> ExternResult<ValidateCallbackResult> {
    if target.clone().into_action_hash().is_none() {
        return verdict(Some("a link must lead to a record"));
    }
    match link_type {
        LinkTypes::ToMember | LinkTypes::ToMessage => verdict(None),
        LinkTypes::ToInfo | LinkTypes::ToOfficer => verdict(only_leader(author)?),
    }
}

fn validate_delete_link(
    author: &AgentPubKey,
    link: ActionHash,
) -> ExternResult<ValidateCallbackResult> {
    let own = must_get_action(link)?.action().author() == author;
    verdict((!own).then_some("only its author may take back a link"))
}

#[hdk_extern]
pub fn validate(op: Op) -> ExternResult<ValidateCallbackResult> {
    match op.flattened::<EntryTypes, LinkTypes>()? {
        FlatOp::CreateEntry(OpEntry::CreateEntry { app_entry, action }) => {
            validate_entry(&app_entry, action.author())
        }
        FlatOp::CreateRecord(OpRecord::CreateEntry { app_entry, action }) => {
            validate_entry(&app_entry, action.author())
        }
        FlatOp::CreateEntry(OpEntry::CreateAgent { agent, action }) => {
            validate_create_agent(&agent, action.prev_action())
        }
        FlatOp::CreateRecord(OpRecord::CreateAgent { agent, action }) => {
            validate_create_agent(&agent, action.prev_action())
        }

        // Whatever changes is written anew, so that every record stays as it was checked.
        FlatOp::CreateEntry(OpEntry::UpdateEntry { .. })
        | FlatOp::CreateRecord(OpRecord::UpdateEntry { .. })
        | FlatOp::Update(_)
        | FlatOp::Delete(_)
        | FlatOp::CreateRecord(OpRecord::DeleteEntry { .. }) => {
            verdict(Some("records of a clan are not changed or deleted"))
        }

        FlatOp::Link(OpLink::CreateLink { link_type, action }) => {
            validate_create_link(link_type, action.author(), &action.data.target_address)
        }
        FlatOp::CreateRecord(OpRecord::CreateLink { link_type, action }) => {
            validate_create_link(link_type, action.author(), &action.data.target_address)
        }
        FlatOp::Link(OpLink::DeleteLink { action, .. }) => {
            validate_delete_link(action.author(), action.data.link_add_address.clone())
        }
        FlatOp::CreateRecord(OpRecord::DeleteLink { action, .. }) => {
            validate_delete_link(action.author(), action.data.link_add_address.clone())
        }
        _ => verdict(None),
    }
}
