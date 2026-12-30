/** What Python itself has: its modules, its functions and what they give back. */

const standardModules = new Set(
  `
  abc annotationlib antigravity argparse array ast asyncio atexit base64 bdb binascii bisect builtins
  bz2 cProfile calendar cmath cmd code codecs codeop collections colorsys compileall compression
  concurrent configparser contextlib contextvars copy copyreg csv ctypes curses dataclasses datetime
  dbm decimal difflib dis doctest email encodings ensurepip enum errno faulthandler fcntl filecmp
  fileinput fnmatch fractions ftplib functools gc genericpath getopt getpass gettext glob graphlib grp
  gzip hashlib heapq hmac html http idlelib imaplib importlib inspect io ipaddress itertools json
  keyword linecache locale logging lzma mailbox marshal math mimetypes mmap modulefinder msvcrt
  multiprocessing netrc nt ntpath nturl2path numbers opcode operator optparse os pathlib pdb pickle
  pickletools pkgutil platform plistlib poplib posix posixpath pprint profile pstats pty pwd
  py_compile pyclbr pydoc pydoc_data pyexpat queue quopri random re readline reprlib resource
  rlcompleter runpy sched secrets select selectors shelve shlex shutil signal site smtplib socket
  socketserver sqlite3 sre_compile sre_constants sre_parse ssl stat statistics string stringprep
  struct subprocess symtable sys sysconfig syslog tabnanny tarfile tempfile termios textwrap this
  threading time timeit tkinter token tokenize tomllib trace traceback tracemalloc tty turtle
  turtledemo types typing unicodedata unittest urllib uuid venv warnings wave weakref webbrowser
  winreg winsound wsgiref xml xmlrpc zipapp zipfile zipimport zlib zoneinfo
`.split(/\s+/),
);

export const builtIns = new Set(
  `
  ArithmeticError AssertionError AttributeError BaseException BaseExceptionGroup BlockingIOError
  BrokenPipeError BufferError BytesWarning ChildProcessError ConnectionAbortedError ConnectionError
  ConnectionRefusedError ConnectionResetError DeprecationWarning EOFError Ellipsis EncodingWarning
  EnvironmentError Exception ExceptionGroup False FileExistsError FileNotFoundError FloatingPointError
  FutureWarning GeneratorExit IOError ImportError ImportWarning IndentationError IndexError
  InterruptedError IsADirectoryError KeyError KeyboardInterrupt LookupError MemoryError
  ModuleNotFoundError NameError None NotADirectoryError NotImplemented NotImplementedError OSError
  OverflowError PendingDeprecationWarning PermissionError ProcessLookupError PythonFinalizationError
  RecursionError ReferenceError ResourceWarning RuntimeError RuntimeWarning StopAsyncIteration
  StopIteration SyntaxError SyntaxWarning SystemError SystemExit TabError TimeoutError True TypeError
  UnboundLocalError UnicodeDecodeError UnicodeEncodeError UnicodeError UnicodeTranslateError
  UnicodeWarning UserWarning ValueError Warning WindowsError ZeroDivisionError _IncompleteInputError
  __build_class__ __debug__ __doc__ __import__ __loader__ __name__ __package__ __spec__ abs aiter all
  anext any ascii bin bool breakpoint bytearray bytes callable chr classmethod compile complex delattr
  dict dir divmod enumerate eval exec filter float format frozenset getattr globals hasattr hash help
  hex id input int isinstance issubclass iter len list locals map max memoryview min next object oct
  open ord pow print property range repr reversed round set setattr slice sorted staticmethod str sum
  super tuple type vars zip __file__
`.split(/\s+/),
);

export const pythonItself = "Python";

/** The package of a module. A module of Python itself counts as "Python". */
export function nameOfPackage(module: string): string {
  const [name] = module.split(".");
  return standardModules.has(name) || name.startsWith("__") ? pythonItself : name;
}

/** Says if a module comes with Python. */
export const isStandard = (module: string) => nameOfPackage(module) === pythonItself;

export const listTypes =
  /^(list|List|set|Set|frozenset|FrozenSet|tuple|Tuple|Sequence|MutableSequence|Iterable|Iterator|Collection|Generator|AsyncIterator|AsyncIterable|AsyncGenerator|deque|Deque|AbstractSet|KeysView|ValuesView)$/;

export const mapTypes = /^(dict|Dict|Mapping|MutableMapping|DefaultDict|defaultdict|OrderedDict)$/;

export const sameAsArgument = /^(Optional|ClassVar|Final|Annotated|Required|NotRequired|Awaitable|Coroutine)$/;

export const plainCalls =
  /^(str|int|float|bytes|bytearray|bool|len|repr|ascii|format|hash|id|ord|chr|bin|hex|oct|input|isinstance|issubclass|callable|hasattr|print|range|open|complex|memoryview|globals|locals|vars|dir)$/;
