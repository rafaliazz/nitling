//! Comments on their way to an agent: `sent` when they wait, `delivered` when an agent has them.

use std::fs::{self, File, TryLockError};
use std::io;
use std::path::{Path, PathBuf};
use std::thread;
use std::time::Duration;

use crate::platform::create_private_folder;
use crate::review::Review;
use crate::storage::files::{self, Lock, Time};

/// Makes the folder for the comments. Nothing can be sent to a branch without it.
pub fn open(data_dir: &Path, id: &str) -> io::Result<()> {
    create_private_folder(&data_dir.join("sent").join(id))
}

/// Closes the folder of a branch that goes off the page.
/// It fails when there are comments that nobody received, so they can't get lost.
pub fn close(data_dir: &Path, id: &str) -> Result<(), String> {
    let folder = data_dir.join("sent").join(id);
    let is_empty = files::json_files(&folder).is_ok_and(|files| files.is_empty());
    let cleaned = if is_empty {
        files::remove_unfinished(&folder)
    } else {
        Ok(())
    };
    match cleaned.and_then(|()| fs::remove_dir(&folder)) {
        Err(error) if error.kind() == io::ErrorKind::DirectoryNotEmpty => Err(format!(
            "Nobody has received the comments in {} yet. Run `nitling wait {id}` first. \
             If it says it can't read a file, look at that file and move it away yourself.",
            folder.display()
        )),
        Err(error) if error.kind() != io::ErrorKind::NotFound => {
            Err(format!("Can't remove {}: {error}", folder.display()))
        }
        _ => Ok(()),
    }
}

/// Puts a new review in the folder, where a waiting agent finds it.
pub fn save(data_dir: &Path, id: &str, review: &Review) -> io::Result<()> {
    let name = format!("{}.json", next_time(data_dir, id));
    files::write_json(&data_dir.join("sent").join(id).join(name), review)
}

/// The reviews that no agent has received yet.
pub fn sent_files(data_dir: &Path, id: &str) -> Result<Vec<PathBuf>, String> {
    let sent = data_dir.join("sent").join(id);
    files::json_files(&sent)
        .map_err(|error| format!("Can't look for comments in {}: {error}", sent.display()))
}

/// Moves a review to `delivered` and says where it is now. Only do this after the agent really got it.
pub fn mark_received(data_dir: &Path, id: &str, file: &Path) -> io::Result<PathBuf> {
    let delivered = data_dir.join("delivered").join(id);
    create_private_folder(&delivered)?;
    let sent_at = file.file_stem().unwrap_or_default().to_string_lossy();
    let received = delivered.join(format!("{sent_at}.{}.json", next_time(data_dir, id)));
    fs::rename(file, &received)?;
    Ok(received)
}

/// Undoes `mark_received`, for when it turns out that the agent didn't get it. The next wait gives it again.
pub fn put_back(data_dir: &Path, id: &str, received: &Path) -> io::Result<()> {
    let name = received.file_name().unwrap_or_default().to_string_lossy();
    let sent_at = name.split('.').next().unwrap_or_default();
    let sent = data_dir.join("sent").join(id);
    fs::rename(received, sent.join(format!("{sent_at}.json")))
}

/// A time for a new file, always later than the files that are there.
/// So the order stays right when the clock of the computer is set back.
pub fn next_time(data_dir: &Path, id: &str) -> Time {
    let newest = ["sent", "delivered", "events"]
        .iter()
        .filter_map(|name| files::json_files(&data_dir.join(name).join(id)).ok())
        .flatten()
        .flat_map(|file| files::times_in_name(&file))
        .max();
    newest.map_or(Time::now(), |newest| Time::now().max(Time(newest.0 + 1)))
}

/// Takes the lock of a branch, or nothing if another wait has it.
/// So every comment goes to one agent only. The system frees the lock when that process dies.
pub fn listen(data_dir: &Path, id: &str) -> Result<Option<Lock>, String> {
    let file = lock_file(data_dir, id);
    let locked = create_private_folder(&data_dir.join("locks"))
        .and_then(|()| {
            File::options()
                .write(true)
                .create(true)
                .truncate(false)
                .open(&file)
        })
        .map(|lock| (lock_soon(&lock), lock));
    match locked {
        Ok((Ok(()), lock)) => Ok(Some(Lock(lock))),
        Ok((Err(TryLockError::WouldBlock), _)) => Ok(None),
        Ok((Err(TryLockError::Error(error)), _)) | Err(error) => {
            Err(format!("Can't lock {}: {error}", file.display()))
        }
    }
}

/// Tries for a moment, because `is_listening` takes the lock very shortly to look.
/// Without this, a wait that starts right then would say that there is another one.
fn lock_soon(lock: &File) -> Result<(), TryLockError> {
    for _ in 0..10 {
        match lock.try_lock() {
            Err(TryLockError::WouldBlock) => thread::sleep(Duration::from_millis(10)),
            result => return result,
        }
    }
    lock.try_lock()
}

/// Says if an agent waits for this branch, by looking if the lock is taken.
pub fn is_listening(data_dir: &Path, id: &str) -> bool {
    File::open(lock_file(data_dir, id))
        .map(Lock)
        .is_ok_and(|lock| matches!(lock.0.try_lock_shared(), Err(TryLockError::WouldBlock)))
}

/// The file that a waiting agent keeps locked.
fn lock_file(data_dir: &Path, id: &str) -> PathBuf {
    data_dir.join("locks").join(format!("{id}.lock"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::tests::empty_data_dir;

    #[test]
    fn a_wait_can_start_while_the_page_looks_if_there_is_one() {
        let data_dir = empty_data_dir("looks-at-lock");
        drop(listen(&data_dir, "a").unwrap());
        let look = Lock(File::open(lock_file(&data_dir, "a")).unwrap());
        look.0.try_lock_shared().unwrap();
        let looking = thread::spawn(move || {
            thread::sleep(Duration::from_millis(20));
            drop(look);
        });
        assert!(listen(&data_dir, "a").unwrap().is_some());
        looking.join().unwrap();
        fs::remove_dir_all(data_dir).unwrap();
    }
}
