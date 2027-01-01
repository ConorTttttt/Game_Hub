//! One clan: what it is called, who is in it, and who may let others in.

mod chat;

use clan_integrity::*;
use hdk::prelude::*;

#[hdk_extern]
pub fn init(_: ()) -> ExternResult<InitCallbackResult> {
    let mut functions = HashSet::new();
    functions.insert((zome_info()?.name, "recv_remote_signal".into()));
    create_cap_grant(CapGrant::new_zome_call_grant(
        "chat".into(),
        GrantConstraint::Unrestricted,
        GrantedFunctions::Listed(functions),
    ))?;
    Ok(InitCallbackResult::Pass)
}

fn anchor(kind: &str) -> ExternResult<EntryHash> {
    Path::from(kind).path_entry_hash()
}

fn links(kind: &str, link_type: LinkTypes) -> ExternResult<Vec<Link>> {
    let mut links = get_links(
        LinkQuery::try_new(anchor(kind)?, link_type)?,
        GetStrategy::Local,
    )?;
    links.sort_by_key(|link| core::cmp::Reverse(link.timestamp));
    Ok(links)
}

/// The record that a link leads to, if it is here and by the author of the link.
fn target(link: &Link) -> ExternResult<Option<Record>> {
    let Some(hash) = link.target.clone().into_action_hash() else {
        return Ok(None);
    };
    let record = get(hash, GetOptions::local())?;
    Ok(record.filter(|record| record.action().author() == &link.author))
}

fn read<T>(record: &Record) -> Option<T>
where
    T: TryFrom<SerializedBytes, Error = SerializedBytesError>,
{
    record.entry().to_app_option::<T>().ok().flatten()
}

fn me() -> ExternResult<AgentPubKey> {
    Ok(agent_info()?.agent_initial_pubkey)
}

fn guest_error(reason: &str) -> WasmError {
    wasm_error!(WasmErrorInner::Guest(reason.into()))
}

#[hdk_extern]
pub fn set_info(info: ClanInfo) -> ExternResult<()> {
    let hash = create_entry(EntryTypes::ClanInfo(info))?;
    create_link(anchor("info")?, hash, LinkTypes::ToInfo, ())?;
    Ok(())
}

/// The admission that I joined with, from the start of my own chain.
fn my_admission() -> ExternResult<Option<Admission>> {
    let filter = ChainQueryFilter::new().action_type(ActionType::AgentValidationPkg);
    for record in query(filter)? {
        if let ActionData::AgentValidationPkg(AgentValidationPkgData {
            membrane_proof: Some(proof),
        }) = &record.action().data
        {
            return Ok(Admission::try_from((**proof).clone()).ok());
        }
    }
    Ok(None)
}

#[derive(Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Introduction {
    pub nickname: String,
    pub lobby_key: AgentPubKey,
}

fn take_back_my_links() -> ExternResult<()> {
    let me = me()?;
    for link in links("members", LinkTypes::ToMember)? {
        if link.author == me {
            delete_link(link.create_link_hash, GetOptions::local())?;
        }
    }
    Ok(())
}

/// Puts me on the list of members, or changes how I am called there.
#[hdk_extern]
pub fn introduce_myself(input: Introduction) -> ExternResult<()> {
    let Introduction {
        nickname,
        lobby_key,
    } = input;
    take_back_my_links()?;
    let admission = my_admission()?;
    let hash = create_entry(EntryTypes::Member(Member {
        nickname,
        lobby_key,
        admission,
    }))?;
    create_link(anchor("members")?, hash, LinkTypes::ToMember, ())?;
    Ok(())
}

/// Takes me off the list of members.
#[hdk_extern]
pub fn leave(_: ()) -> ExternResult<()> {
    take_back_my_links()
}

fn officers() -> ExternResult<Vec<Officer>> {
    let mut officers = Vec::new();
    for link in links("officers", LinkTypes::ToOfficer)? {
        if let Some(officer) = target(&link)?.as_ref().and_then(read) {
            officers.push(officer);
        }
    }
    Ok(officers)
}

/// The leader lets a member admit others.
#[hdk_extern]
pub fn appoint(officer: AgentPubKey) -> ExternResult<()> {
    if officers()?.iter().any(|o| o.officer == officer) {
        return Ok(());
    }
    let statement = Statement::Officer {
        officer: officer.clone(),
    };
    let signature = sign(me()?, statement)?;
    let hash = create_entry(EntryTypes::Officer(Officer { officer, signature }))?;
    create_link(anchor("officers")?, hash, LinkTypes::ToOfficer, ())?;
    Ok(())
}

#[derive(Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct NewMember {
    /// The key that the new member made for this clan.
    pub member: AgentPubKey,
    pub lobby_key: AgentPubKey,
}

/// Signs what a new member needs to join. Nothing is written until they do.
#[hdk_extern]
pub fn admit(input: NewMember) -> ExternResult<Admission> {
    let NewMember { member, lobby_key } = input;
    let me = me()?;
    let officer_signature = if me == leader()? {
        None
    } else {
        let mine = officers()?.into_iter().find(|o| o.officer == me);
        let mine = mine.ok_or_else(|| guest_error("only the leader and officers admit members"))?;
        Some(mine.signature)
    };
    let statement = Statement::Admitted {
        member: member.clone(),
        lobby_key: lobby_key.clone(),
    };
    Ok(Admission {
        signature: sign(me.clone(), statement)?,
        member,
        lobby_key,
        admitted_by: me,
        officer_signature,
    })
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub enum Role {
    Leader,
    Officer,
    Member,
}

#[derive(Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ListedMember {
    pub agent: AgentPubKey,
    pub lobby_key: AgentPubKey,
    pub nickname: String,
    pub role: Role,
}

#[derive(Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Clan {
    pub leader: AgentPubKey,
    /// None until it has arrived here.
    pub info: Option<ClanInfo>,
    pub members: Vec<ListedMember>,
}

fn newest_info() -> ExternResult<Option<ClanInfo>> {
    for link in links("info", LinkTypes::ToInfo)? {
        if let Some(info) = target(&link)?.as_ref().and_then(read) {
            return Ok(Some(info));
        }
    }
    Ok(None)
}

#[hdk_extern]
pub fn get_clan(_: ()) -> ExternResult<Clan> {
    let leader = leader()?;
    let officers: HashSet<AgentPubKey> = officers()?.into_iter().map(|o| o.officer).collect();
    let mut members = Vec::new();
    let mut seen = HashSet::new();
    for link in links("members", LinkTypes::ToMember)? {
        if seen.contains(&link.author) {
            continue;
        }
        let Some(member) = target(&link)?.as_ref().and_then(read::<Member>) else {
            continue;
        };
        let agent = link.author;
        seen.insert(agent.clone());
        let role = if agent == leader {
            Role::Leader
        } else if officers.contains(&agent) {
            Role::Officer
        } else {
            Role::Member
        };
        members.push(ListedMember {
            agent,
            lobby_key: member.lobby_key,
            nickname: member.nickname,
            role,
        });
    }
    Ok(Clan {
        leader,
        info: newest_info()?,
        members,
    })
}
