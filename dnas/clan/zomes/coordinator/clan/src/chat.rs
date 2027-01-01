//! The chat of the clan. Messages are kept in the clan's network, so that members who were
//! away read them later. Members who are here also get them directly, without waiting.

use crate::*;

const DAY: i64 = 24 * 60 * 60 * 1_000_000;
const SHOWN_DAYS: i64 = 30;
const MAX_SHOWN: usize = 200;

fn day(day: i64) -> String {
    format!("chat.{day}")
}

fn day_of(time: Timestamp) -> i64 {
    time.as_micros() / DAY
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ChatMessage {
    pub hash: ActionHash,
    pub author: AgentPubKey,
    pub at: Timestamp,
    /// None if the reader said that they have it already.
    pub message: Option<Message>,
}

/// What goes to the members who are here, and from there to their app.
#[derive(Serialize, Deserialize, Debug, SerializedBytes)]
#[serde(rename_all = "camelCase", tag = "type")]
pub enum ChatNews {
    Said { hash: ActionHash, message: Message },
    TakenBack { hash: ActionHash },
}

#[derive(Serialize, Deserialize, Debug)]
pub struct HeardNews {
    pub from: AgentPubKey,
    pub at: Timestamp,
    pub news: ChatNews,
}

#[derive(Serialize, Deserialize, Debug)]
pub struct SayInput {
    pub message: Message,
    pub to: Vec<AgentPubKey>,
}

#[hdk_extern]
pub fn say(input: SayInput) -> ExternResult<ChatMessage> {
    let SayInput { message, to } = input;
    let hash = create_entry(EntryTypes::Message(message.clone()))?;
    let at = sys_time()?;
    let base = anchor(&day(day_of(at)))?;
    create_link(base, hash.clone(), LinkTypes::ToMessage, ())?;
    let news = ChatNews::Said {
        hash: hash.clone(),
        message: message.clone(),
    };
    send_remote_signal(news, to)?;
    Ok(ChatMessage {
        hash,
        author: me()?,
        at,
        message: Some(message),
    })
}

#[derive(Serialize, Deserialize, Debug)]
pub struct TakeBackInput {
    pub hash: ActionHash,
    pub to: Vec<AgentPubKey>,
}

/// Removes one of my messages from the chat of everybody.
#[hdk_extern]
pub fn take_back(input: TakeBackInput) -> ExternResult<()> {
    let TakeBackInput { hash, to } = input;
    let me = me()?;
    let record = get(hash.clone(), GetOptions::local())?;
    let record = record.filter(|record| record.action().author() == &me);
    let record = record.ok_or_else(|| guest_error("only your own messages can be taken back"))?;
    let day_written = day_of(record.action().timestamp());
    // The link was made a moment after the message, maybe on the next day.
    for d in day_written..=day_written + 1 {
        for link in links(&day(d), LinkTypes::ToMessage)? {
            if link.author == me && link.target == hash.clone().into() {
                delete_link(link.create_link_hash, GetOptions::local())?;
            }
        }
    }
    send_remote_signal(ChatNews::TakenBack { hash }, to)
}

/// The newest messages of the last 30 days, oldest first.
#[hdk_extern]
pub fn get_messages(known: Vec<ActionHash>) -> ExternResult<Vec<ChatMessage>> {
    let known: HashSet<ActionHash> = known.into_iter().collect();
    let today = day_of(sys_time()?);
    let mut messages = Vec::new();
    let mut seen = HashSet::new();
    // The clock of another member may be ahead, so their messages can be from tomorrow.
    for d in (today - SHOWN_DAYS..=today + 1).rev() {
        for link in links(&day(d), LinkTypes::ToMessage)? {
            if messages.len() >= MAX_SHOWN {
                break;
            }
            let Some(hash) = link.target.clone().into_action_hash() else {
                continue;
            };
            if !seen.insert(hash.clone()) {
                continue;
            }
            let message = if known.contains(&hash) {
                None
            } else {
                match target(&link)?.as_ref().and_then(read::<Message>) {
                    Some(message) => Some(message),
                    None => continue,
                }
            };
            messages.push(ChatMessage {
                hash,
                author: link.author,
                at: link.timestamp,
                message,
            });
        }
    }
    messages.sort_by_key(|m| m.at);
    Ok(messages)
}

#[hdk_extern]
pub fn recv_remote_signal(news: ChatNews) -> ExternResult<()> {
    if let ChatNews::Said { message, .. } = &news {
        if message_problem(message).is_some() {
            return Ok(());
        }
    }
    emit_signal(HeardNews {
        from: call_info()?.provenance,
        at: sys_time()?,
        news,
    })
}
