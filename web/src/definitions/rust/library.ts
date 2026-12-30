/** What Rust itself has, and what its methods give back. */

export const standardCrates = new Set(["std", "core", "alloc", "proc_macro", "test"]);

const prelude = new Set(
  `
  Option Some None Result Ok Err Vec String Box ToString ToOwned Default Clone Copy Send Sync Sized Drop Fn FnMut
  FnOnce AsRef AsMut From Into TryFrom TryInto Iterator IntoIterator Extend DoubleEndedIterator ExactSizeIterator
  FromIterator Eq PartialEq Ord PartialOrd Debug Hash Unpin Future IntoFuture drop
  u8 u16 u32 u64 u128 usize i8 i16 i32 i64 i128 isize f32 f64 bool char str
  println print eprintln eprint format vec assert assert_eq assert_ne debug_assert debug_assert_eq panic todo
  unimplemented unreachable write writeln matches include include_str include_bytes concat env option_env dbg
  thread_local cfg line file column stringify module_path compile_error
  derive test cfg_attr allow warn deny forbid expect must_use inline cold doc non_exhaustive repr path global_allocator
  ignore should_panic deprecated no_mangle automatically_derived macro_export macro_use windows unix not any all
  target_os target_arch debug_assertions feature main transparent C
  `
    .trim()
    .split(/\s+/),
);

/** Says if a name can be used in Rust without a `use`. */
export function isInPrelude(name: string): boolean {
  return prelude.has(name);
}

export const pointers = /^(Box|Rc|Arc|Cow|Ref|RefMut|MutexGuard|RwLockReadGuard|RwLockWriteGuard|Pin|ManuallyDrop|Reverse|Mutex|RwLock|RefCell|Cell|OnceLock|OnceCell|LazyLock|LazyCell)$/;
export const lists = /^(Vec|VecDeque|HashSet|BTreeSet|BinaryHeap|IntoIterator|Iterator|DoubleEndedIterator|ExactSizeIterator|Peekable|Iter|IntoIter)$/;
export const maps = /^(HashMap|BTreeMap)$/;
export const maybes = /^(Option|Result|LockResult|PoisonError)$/;

const otherMethods = new Set(
  `
  push push_str insert_str extend truncate resize clear remove contains contains_key entry or_insert or_default keys
  is_empty len capacity reserve with_capacity trim trim_start trim_end trim_matches split splitn rsplit split_whitespace
  split_once rsplit_once split_at split_terminator split_first split_last lines chars char_indices bytes starts_with
  ends_with strip_prefix strip_suffix join concat replace to_string into try_into from parse as_str as_bytes to_lowercase
  to_uppercase to_ascii_lowercase to_ascii_uppercase eq_ignore_ascii_case is_some is_none is_ok is_err err map_err
  unwrap_err expect_err transpose flatten zip unzip fold sum product count enumerate windows chunks sort sort_unstable
  dedup swap reverse fill copy_from_slice cmp partial_cmp eq ne hash fmt wait spawn output status arg args send recv
  try_recv recv_timeout store load swap_remove fetch_add compare_exchange elapsed duration_since as_secs as_millis
  read_to_string read_to_end read_line read_exact write_all write_str write_fmt flush to_path_buf to_string_lossy to_str
  file_name extension parent exists is_dir is_file with_extension with_file_name display as_ptr is_null add sub offset
  wrapping_add wrapping_sub checked_add checked_sub saturating_add saturating_sub pow abs downcast_ref type_id poll
  `
    .trim()
    .split(/\s+/),
);

/** Says if this is the name of a well-known method of the standard library. */
export function isStandardMethod(name: string): boolean {
  return [sameList, givesElement, givesInside, takesElement, otherMethods].some((names) => names.has(name));
}

export const derivedTraits = new Map([
  ["clone", "Clone"],
  ["default", "Default"],
  ["eq", "PartialEq"],
  ["ne", "PartialEq"],
  ["cmp", "Ord"],
  ["partial_cmp", "PartialOrd"],
  ["hash", "Hash"],
  ["fmt", "Debug"],
  ["serialize", "Serialize"],
  ["deserialize", "Deserialize"],
]);

export const sameValue = new Set([
  "clone", "cloned", "copied", "as_ref", "as_mut", "as_deref", "as_deref_mut", "borrow", "borrow_mut", "to_owned",
  "by_ref", "lock", "into_inner", "read", "write", "deref", "take", "ok", "ok_or", "ok_or_else", "or", "or_else",
  "map_err", "inspect", "inspect_err", "leak",
]);

export const sameList = new Set([
  ...sameValue, "iter", "iter_mut", "into_iter", "drain", "filter", "rev", "skip", "skip_while", "take_while", "step_by",
  "chain", "peekable", "fuse", "collect", "to_vec", "as_slice", "as_mut_slice", "into_boxed_slice", "split_off",
]);

export const givesElement = new Set([
  "next", "next_back", "last", "first", "first_mut", "last_mut", "get", "get_mut", "pop", "pop_front", "pop_back", "nth",
  "find", "min_by_key", "max_by_key", "min_by", "max_by", "min", "max", "peek", "front", "back", "reduce", "rfind",
]);

export const givesInside = new Set([
  "unwrap", "expect", "unwrap_or", "unwrap_or_else", "unwrap_or_default", "insert", "get_or_insert_with", "or_insert_with",
]);

export const takesElement = new Set([
  "map", "filter", "for_each", "any", "all", "find", "position", "flat_map", "filter_map", "find_map", "inspect",
  "take_while", "skip_while", "partition", "max_by_key", "min_by_key", "sort_by_key", "sort_unstable_by_key", "retain",
  "is_some_and", "is_none_or", "is_ok_and", "and_then", "map_or", "map_or_else", "rposition", "rfind", "map_while",
  "sort_by", "sort_unstable_by", "min_by", "max_by", "dedup_by_key", "try_for_each", "sort_by_cached_key",
]);
