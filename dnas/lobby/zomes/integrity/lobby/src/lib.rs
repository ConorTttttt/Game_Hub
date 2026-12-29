//! The rules of the public lobby, where players of all games find each other.
//!
//! Only adverts and short-lived "I was here" links are stored. Who is online
//! now, and every request to play, travels as a signal and leaves no record.

pub mod advert;
pub use advert::*;

use hdi::prelude::*;

#[derive(Serialize, Deserialize)]
#[serde(tag = "type")]
#[hdk_entry_types]
#[unit_enum(UnitEntryTypes)]
pub enum EntryTypes {
    Advert(Advert),
}

#[derive(Serialize, Deserialize)]
#[hdk_link_types]
pub enum LinkTypes {
    /// From the day on which an advert expires to the advert.
    AdvertByExpiryDay,
    /// From an hour to an agent who was in the lobby in it.
    HereInHour,
}

fn invalid(reason: &str) -> ExternResult<ValidateCallbackResult> {
    Ok(ValidateCallbackResult::Invalid(reason.into()))
}

#[hdk_extern]
pub fn genesis_self_check(_data: GenesisSelfCheckData) -> ExternResult<ValidateCallbackResult> {
    Ok(ValidateCallbackResult::Valid)
}

fn validate_advert(advert: &Advert, posted_at: Timestamp) -> ExternResult<ValidateCallbackResult> {
    match advert_problem(advert, posted_at) {
        Some(problem) => invalid(problem),
        None => Ok(ValidateCallbackResult::Valid),
    }
}

/// Whoever made a record is the only one who may take it back.
fn validate_delete(author: &AgentPubKey, original: ActionHash) -> ExternResult<ValidateCallbackResult> {
    if must_get_action(original)?.action().author() == author {
        Ok(ValidateCallbackResult::Valid)
    } else {
        invalid("only its author may take back a record")
    }
}

#[hdk_extern]
pub fn validate(op: Op) -> ExternResult<ValidateCallbackResult> {
    match op.flattened::<EntryTypes, LinkTypes>()? {
        FlatOp::CreateEntry(OpEntry::CreateEntry {
            app_entry: EntryTypes::Advert(advert),
            action,
        }) => validate_advert(&advert, action.timestamp()),
        FlatOp::CreateRecord(OpRecord::CreateEntry {
            app_entry: EntryTypes::Advert(advert),
            action,
        }) => validate_advert(&advert, action.timestamp()),

        FlatOp::CreateEntry(OpEntry::UpdateEntry { .. })
        | FlatOp::CreateRecord(OpRecord::UpdateEntry { .. })
        | FlatOp::Update(_) => invalid("an advert is not changed but withdrawn"),

        FlatOp::Delete(OpDelete { action }) => {
            validate_delete(action.author(), action.data.deletes_address.clone())
        }
        FlatOp::CreateRecord(OpRecord::DeleteEntry { action, .. }) => {
            validate_delete(action.author(), action.data.deletes_address.clone())
        }

        FlatOp::Link(OpLink::CreateLink { link_type, action }) => validate_create_link(
            link_type,
            action.author(),
            &action.data.target_address,
        ),
        FlatOp::CreateRecord(OpRecord::CreateLink { link_type, action }) => validate_create_link(
            link_type,
            action.author(),
            &action.data.target_address,
        ),

        FlatOp::Link(OpLink::DeleteLink { action, .. }) => {
            validate_delete(action.author(), action.data.link_add_address.clone())
        }
        FlatOp::CreateRecord(OpRecord::DeleteLink { action, .. }) => {
            validate_delete(action.author(), action.data.link_add_address.clone())
        }
        _ => Ok(ValidateCallbackResult::Valid),
    }
}

/// Readers check that an advert is by the author of its link, because the
/// advert may arrive here after the link.
fn validate_create_link(
    link_type: LinkTypes,
    author: &AgentPubKey,
    target: &AnyLinkableHash,
) -> ExternResult<ValidateCallbackResult> {
    match link_type {
        LinkTypes::AdvertByExpiryDay if target.clone().into_action_hash().is_none() => {
            invalid("an advert link must lead to an advert")
        }
        LinkTypes::HereInHour if target.clone().into_agent_pub_key().as_ref() != Some(author) => {
            invalid("an agent may only list themselves")
        }
        _ => Ok(ValidateCallbackResult::Valid),
    }
}
