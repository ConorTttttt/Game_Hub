//! Adverts for games, who is here, and messages between the players here.

use hdk::prelude::*;
use lobby_integrity::*;

const HOUR: i64 = 60 * 60 * 1_000_000;
const DAY: i64 = 24 * HOUR;
/// An advert expires at most 7 days and 3 hours after it was posted.
const EXPIRY_DAYS: i64 = 8;

#[hdk_extern]
pub fn init(_: ()) -> ExternResult<InitCallbackResult> {
    let mut functions = HashSet::new();
    functions.insert((zome_info()?.name, "recv_remote_signal".into()));
    create_cap_grant(CapGrant::new_zome_call_grant(
        "messages".into(),
        GrantConstraint::Unrestricted,
        GrantedFunctions::Listed(functions),
    ))?;
    Ok(InitCallbackResult::Pass)
}

/// Nothing is stored at an anchor. Its hash is only the base of links.
fn anchor(kind: &str, period: i64) -> ExternResult<EntryHash> {
    Path::from(format!("{kind}.{period}")).path_entry_hash()
}

fn expiry_day(expires_at: Timestamp) -> ExternResult<EntryHash> {
    anchor("adverts", expires_at.as_micros() / DAY)
}

fn links(base: EntryHash, link_type: LinkTypes) -> ExternResult<Vec<Link>> {
    get_links(LinkQuery::try_new(base, link_type)?, GetStrategy::Local)
}

#[derive(Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PostedAdvert {
    pub hash: ActionHash,
    pub author: AgentPubKey,
    pub posted_at: Timestamp,
    pub advert: Advert,
}

#[hdk_extern]
pub fn post_advert(advert: Advert) -> ExternResult<ActionHash> {
    let hash = create_entry(EntryTypes::Advert(advert.clone()))?;
    create_link(
        expiry_day(advert.expires_at)?,
        hash.clone(),
        LinkTypes::AdvertByExpiryDay,
        (),
    )?;
    Ok(hash)
}

#[hdk_extern]
pub fn withdraw_advert(hash: ActionHash) -> ExternResult<()> {
    let Some(posted) = read_advert(hash.clone())? else {
        return Ok(());
    };
    for link in links(expiry_day(posted.advert.expires_at)?, LinkTypes::AdvertByExpiryDay)? {
        if link.target.clone().into_action_hash().as_ref() == Some(&hash)
            && link.author == posted.author
        {
            delete_link(link.create_link_hash, GetOptions::local())?;
        }
    }
    delete_entry(hash)?;
    Ok(())
}

/// None if the advert is not here yet or was withdrawn.
fn read_advert(hash: ActionHash) -> ExternResult<Option<PostedAdvert>> {
    let Some(record) = get(hash.clone(), GetOptions::local())? else {
        return Ok(None);
    };
    let Ok(Some(advert)) = record.entry().to_app_option::<Advert>() else {
        return Ok(None);
    };
    Ok(Some(PostedAdvert {
        hash,
        author: record.action().author().clone(),
        posted_at: record.action().timestamp(),
        advert,
    }))
}

/// Every advert that has not expired, newest first.
#[hdk_extern]
pub fn get_adverts(_: ()) -> ExternResult<Vec<PostedAdvert>> {
    let now = sys_time()?;
    let today = now.as_micros() / DAY;
    let mut adverts = Vec::new();
    let mut seen = HashSet::new();
    for day in today..=today + EXPIRY_DAYS {
        for link in links(anchor("adverts", day)?, LinkTypes::AdvertByExpiryDay)? {
            let Some(hash) = link.target.into_action_hash() else {
                continue;
            };
            if !seen.insert(hash.clone()) {
                continue;
            }
            if let Some(posted) = read_advert(hash)? {
                if posted.author == link.author && posted.advert.expires_at > now {
                    adverts.push(posted);
                }
            }
        }
    }
    adverts.sort_by_key(|a| core::cmp::Reverse(a.posted_at));
    Ok(adverts)
}

/// Lists me for this hour, once.
#[hdk_extern]
pub fn arrive(_: ()) -> ExternResult<()> {
    let me = agent_info()?.agent_initial_pubkey;
    let hour = anchor("here", sys_time()?.as_micros() / HOUR)?;
    if links(hour.clone(), LinkTypes::HereInHour)?
        .iter()
        .any(|link| link.author == me)
    {
        return Ok(());
    }
    create_link(hour, me, LinkTypes::HereInHour, ())?;
    Ok(())
}

/// The other agents who were here in this hour or the one before. Ask each of
/// them with a message whether they still are.
#[hdk_extern]
pub fn get_recent_agents(_: ()) -> ExternResult<Vec<AgentPubKey>> {
    let me = agent_info()?.agent_initial_pubkey;
    let hour = sys_time()?.as_micros() / HOUR;
    let mut agents = HashSet::new();
    for hour in [hour - 1, hour] {
        for link in links(anchor("here", hour)?, LinkTypes::HereInHour)? {
            if link.author != me {
                agents.insert(link.author);
            }
        }
    }
    Ok(agents.into_iter().collect())
}

#[derive(Serialize, Deserialize, Debug)]
pub struct SendInput {
    pub content: String,
    pub agents: Vec<AgentPubKey>,
}

#[derive(Serialize, Deserialize, Debug, SerializedBytes)]
pub struct Message {
    pub content: String,
}

#[derive(Serialize, Deserialize, Debug)]
pub struct ReceivedMessage {
    pub content: String,
    pub from: AgentPubKey,
}

/// Longer messages are not delivered, so nobody can flood a player's app with one call.
const MAX_MESSAGE: usize = 4_000;

#[hdk_extern]
pub fn send_message(input: SendInput) -> ExternResult<()> {
    send_remote_signal(
        Message {
            content: input.content,
        },
        input.agents,
    )
}

#[hdk_extern]
pub fn recv_remote_signal(message: Message) -> ExternResult<()> {
    if message.content.len() > MAX_MESSAGE {
        return Ok(());
    }
    emit_signal(ReceivedMessage {
        content: message.content,
        from: call_info()?.provenance,
    })
}
