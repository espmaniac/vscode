#---------------------------------------------------------------------------------------------
#  Copyright (c) Microsoft Corporation. All rights reserved.
#  Licensed under the MIT License. See License.txt in the project root for license information.
#---------------------------------------------------------------------------------------------

"""Connects the site of the editor to this computer, with nothing but Python 3.8 or newer.

macOS and Linux:  curl -fsSL <site>/connect.py | python3 -
Windows:          irm <site>/connect.py | python -

It gives the editor the files, the search, the terminals and the language servers of this computer. The editor runs its
extensions in the browser then; `connect.sh` and `connect.ps1` install the server that runs them here.
"""

import base64
import fnmatch
import hashlib
import hmac
import json
import os
import re
import secrets
import shutil
import signal
import stat
import struct
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, quote, urlsplit

SITE = ''  # `SITE_URL=... node site/make.ts` puts the address of the site here
VERSION = 'light-1'
IS_WINDOWS = os.name == 'nt'
KEY_SYMBOLS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'  # without those that look alike
SKIPPED_FOLDERS = {'.git', 'node_modules', '__pycache__', '.venv', '.hg', '.svn'}


# region Files

def to_local(path):
    """The path of a URI, such as `/c:/Users`, as one of this computer."""
    if IS_WINDOWS:
        path = path.lstrip('/') if re.match(r'^/[A-Za-z]:', path) else path
        return os.path.normpath(path + '/' if path.endswith(':') else path)
    return path


def to_uri_path(path):
    path = path.replace('\\', '/') if IS_WINDOWS else path
    return path if path.startswith('/') else '/' + path


def get_type(mode):
    return 2 if stat.S_ISDIR(mode) else 1 if stat.S_ISREG(mode) else 0


def get_stat(path):
    info = os.lstat(path)
    is_link = stat.S_ISLNK(info.st_mode)
    if is_link:
        try:
            info = os.stat(path)
        except OSError:
            pass  # it points to nothing
    return {
        'type': get_type(info.st_mode) | (64 if is_link else 0),
        'size': info.st_size,
        'mtime': int(info.st_mtime * 1000),
        'ctime': int(info.st_ctime * 1000),
        'readonly': not os.access(path, os.W_OK),
    }


def list_folder(path):
    entries = []
    with os.scandir(path) as items:
        for item in items:
            try:
                kind = get_type(item.stat().st_mode)
            except OSError:
                kind = 0
            entries.append([item.name, kind | (64 if item.is_symlink() else 0)])
    return entries


def write_file(path, content, create, overwrite):
    exists = os.path.exists(path)
    if exists and not overwrite:
        raise FileExistsError(path)
    if not exists and not create:
        raise FileNotFoundError(path)
    with open(path, 'wb') as file:
        file.write(content)


def delete(path, recursive):
    if os.path.isdir(path) and not os.path.islink(path):
        shutil.rmtree(path) if recursive else os.rmdir(path)
    else:
        os.remove(path)


def rename(path, target, overwrite):
    # The names of some file systems differ in more than their case
    if os.path.exists(target) and not (os.path.exists(path) and os.path.samefile(path, target)):
        if not overwrite:
            raise FileExistsError(target)
        delete(target, True)
    os.rename(path, target)


def get_error_code(error):
    for kind, code in ((FileNotFoundError, 'FileNotFound'), (FileExistsError, 'FileExists'), (IsADirectoryError, 'FileIsADirectory'),
                       (NotADirectoryError, 'FileNotADirectory'), (PermissionError, 'NoPermissions')):
        if isinstance(error, kind):
            return code
    return 'Unavailable'


# endregion

# region Search

def glob_to_regex(glob):
    """Reads a glob of the editor, where `**` stands for any number of folders."""
    result, i = '', 0
    while i < len(glob):
        if glob.startswith('**/', i):
            result, i = result + '(?:.*/)?', i + 3
        elif glob.startswith('**', i):
            result, i = result + '.*', i + 2
        elif glob[i] == '*':
            result, i = result + '[^/]*', i + 1
        elif glob[i] == '?':
            result, i = result + '[^/]', i + 1
        elif glob[i] == '{' and '}' in glob[i:]:
            end = glob.index('}', i)
            result, i = result + '(?:' + '|'.join(glob_to_regex(part) for part in glob[i + 1:end].split(',')) + ')', end + 1
        else:
            result, i = result + re.escape(glob[i]), i + 1
    return result


def compile_globs(globs):
    return re.compile('|'.join('(?:%s)(?:/.*)?' % glob_to_regex(glob) for glob in globs)) if globs else None


def walk(folder, includes, excludes, is_cancelled):
    """The files in a folder, as paths relative to it."""
    included, excluded = compile_globs(includes), compile_globs(excludes)
    for parent, folders, files in os.walk(folder):
        if is_cancelled():
            return
        base = os.path.relpath(parent, folder).replace('\\', '/')
        base = '' if base == '.' else base + '/'
        folders[:] = sorted(name for name in folders if name not in SKIPPED_FOLDERS and not (excluded and excluded.fullmatch(base + name)))
        for name in sorted(files):
            path = base + name
            if not (excluded and excluded.fullmatch(path)) and (not included or included.fullmatch(path)):
                yield path


def search_files(query, is_cancelled):
    """The files whose path has the characters of the pattern, in their order."""
    pattern = re.compile('.*'.join(re.escape(character) for character in query['pattern'].replace(' ', '')), re.IGNORECASE)
    found = []
    for path in walk(to_local(query['folder']), query['includes'], query['excludes'], is_cancelled):
        if pattern.search(path):
            found.append(path)
            if len(found) >= query['maxResults']:
                break
    return found


def search_text(query, is_cancelled):
    """The lines with the text, as path, line number, text and the start and end of each match."""
    expression = query['pattern'] if query['isRegExp'] else re.escape(query['pattern'])
    pattern = re.compile(r'\b(?:%s)\b' % expression if query['isWordMatch'] else expression, 0 if query['isCaseSensitive'] else re.IGNORECASE)
    folder, count = to_local(query['folder']), 0
    for path in walk(folder, query['includes'], query['excludes'], is_cancelled):
        try:
            full_path = os.path.join(folder, path)
            if os.path.getsize(full_path) > 5000000:
                continue
            with open(full_path, 'rb') as file:
                content = file.read()
        except OSError:
            continue
        if b'\0' in content[:8000]:
            continue  # not a text
        for number, line in enumerate(content.decode('utf-8', 'replace').splitlines()):
            matches = [match.span() for match in pattern.finditer(line) if match.end() > match.start()]
            if matches:
                yield [path, number, line[:1000], matches[:100]]
                count += 1
                if count >= query['maxResults']:
                    return


# endregion

# region Terminals

class UnixTerminal:

    def __init__(self, command, folder, environment, columns, rows):
        import pty
        self.process, self.file = pty.fork()
        if self.process == 0:
            try:
                os.chdir(folder)
                os.execvpe(command[0], command, environment)
            finally:
                os._exit(1)
        self.resize(columns, rows)

    def read(self):
        try:
            return os.read(self.file, 65536)
        except OSError:
            return b''

    def write(self, data):
        while data:
            data = data[os.write(self.file, data):]

    def resize(self, columns, rows):
        import fcntl
        import termios
        fcntl.ioctl(self.file, termios.TIOCSWINSZ, struct.pack('HHHH', rows, columns, 0, 0))

    def close(self):
        try:
            os.killpg(self.process, signal.SIGHUP)
        except OSError:
            pass
        os.close(self.file)

    def wait(self):
        status = os.waitpid(self.process, 0)[1]
        return os.WEXITSTATUS(status) if os.WIFEXITED(status) else 128 + os.WTERMSIG(status)


class WindowsTerminal:
    """A pseudo console, which Windows has since 2018. Python does not know it."""

    def __init__(self, command, folder, environment, columns, rows):
        import ctypes
        from ctypes import wintypes

        class StartupInfo(ctypes.Structure):
            _fields_ = [('cb', wintypes.DWORD), ('reserved', wintypes.LPWSTR), ('desktop', wintypes.LPWSTR), ('title', wintypes.LPWSTR),
                        ('numbers', wintypes.DWORD * 8), ('show', wintypes.WORD), ('size2', wintypes.WORD), ('reserved2', ctypes.c_void_p),
                        ('input', wintypes.HANDLE), ('output', wintypes.HANDLE), ('error', wintypes.HANDLE), ('attributes', ctypes.c_void_p)]

        class ProcessInformation(ctypes.Structure):
            _fields_ = [('process', wintypes.HANDLE), ('thread', wintypes.HANDLE), ('process_id', wintypes.DWORD), ('thread_id', wintypes.DWORD)]

        self.ctypes, self.wintypes = ctypes, wintypes
        self.kernel = kernel = ctypes.WinDLL('kernel32', use_last_error=True)
        kernel.CreatePseudoConsole.argtypes = [wintypes.DWORD, wintypes.HANDLE, wintypes.HANDLE, wintypes.DWORD, ctypes.POINTER(ctypes.c_void_p)]
        kernel.CreatePseudoConsole.restype = ctypes.c_long
        kernel.ResizePseudoConsole.argtypes = [ctypes.c_void_p, wintypes.DWORD]
        kernel.ClosePseudoConsole.argtypes = [ctypes.c_void_p]
        kernel.ClosePseudoConsole.restype = None
        kernel.InitializeProcThreadAttributeList.argtypes = [ctypes.c_void_p, wintypes.DWORD, wintypes.DWORD, ctypes.POINTER(ctypes.c_size_t)]
        kernel.UpdateProcThreadAttribute.argtypes = [ctypes.c_void_p, wintypes.DWORD, ctypes.c_size_t, ctypes.c_void_p, ctypes.c_size_t, ctypes.c_void_p, ctypes.c_void_p]
        kernel.CreateProcessW.argtypes = [wintypes.LPCWSTR, wintypes.LPWSTR, ctypes.c_void_p, ctypes.c_void_p, wintypes.BOOL, wintypes.DWORD, ctypes.c_void_p, wintypes.LPCWSTR, ctypes.c_void_p, ctypes.c_void_p]
        kernel.CreatePipe.argtypes = [ctypes.POINTER(wintypes.HANDLE), ctypes.POINTER(wintypes.HANDLE), ctypes.c_void_p, wintypes.DWORD]
        kernel.ReadFile.argtypes = [wintypes.HANDLE, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(wintypes.DWORD), ctypes.c_void_p]
        kernel.WriteFile.argtypes = [wintypes.HANDLE, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(wintypes.DWORD), ctypes.c_void_p]
        kernel.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
        kernel.GetExitCodeProcess.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)]
        kernel.CloseHandle.argtypes = [wintypes.HANDLE]

        console_input, self.input = wintypes.HANDLE(), wintypes.HANDLE()
        self.output, console_output = wintypes.HANDLE(), wintypes.HANDLE()
        self.check(kernel.CreatePipe(ctypes.byref(console_input), ctypes.byref(self.input), None, 0))
        self.check(kernel.CreatePipe(ctypes.byref(self.output), ctypes.byref(console_output), None, 0))
        self.console = ctypes.c_void_p()
        result = kernel.CreatePseudoConsole(self.get_size(columns, rows), console_input, console_output, 0, ctypes.byref(self.console))
        if result != 0:
            raise OSError('This version of Windows has no pseudo console (%#x)' % (result & 0xffffffff))
        kernel.CloseHandle(console_input)
        kernel.CloseHandle(console_output)

        size = ctypes.c_size_t()
        kernel.InitializeProcThreadAttributeList(None, 1, 0, ctypes.byref(size))
        self.attributes = ctypes.create_string_buffer(size.value)
        self.check(kernel.InitializeProcThreadAttributeList(self.attributes, 1, 0, ctypes.byref(size)))
        self.check(kernel.UpdateProcThreadAttribute(self.attributes, 0, 0x00020016, self.console, ctypes.sizeof(ctypes.c_void_p), None, None))
        startup, information = StartupInfo(), ProcessInformation()
        startup.cb = ctypes.sizeof(StartupInfo)
        startup.attributes = ctypes.cast(self.attributes, ctypes.c_void_p)
        startup.numbers[7] = 0x100  # without handles, so that it takes the ones of the console
        block = ctypes.create_unicode_buffer(''.join('%s=%s\0' % item for item in environment.items()) + '\0')
        self.check(kernel.CreateProcessW(None, ctypes.create_unicode_buffer(subprocess.list2cmdline(command)), None, None, False, 0x00080000 | 0x00000400,
                                         block, folder, ctypes.byref(startup), ctypes.byref(information)))
        kernel.CloseHandle(information.thread)
        self.process = information.process
        # The console keeps its output open when the shell ends
        threading.Thread(target=self.close_with_process, daemon=True).start()

    def check(self, result):
        if not result:
            raise self.ctypes.WinError(self.ctypes.get_last_error())

    @staticmethod
    def get_size(columns, rows):
        return (rows << 16) | columns

    def close_with_process(self):
        self.kernel.WaitForSingleObject(self.process, 0xffffffff)
        self.close()

    def read(self):
        buffer, count = self.ctypes.create_string_buffer(65536), self.wintypes.DWORD()
        return buffer.raw[:count.value] if self.kernel.ReadFile(self.output, buffer, 65536, self.ctypes.byref(count), None) else b''

    def write(self, data):
        self.kernel.WriteFile(self.input, data, len(data), self.ctypes.byref(self.wintypes.DWORD()), None)

    def resize(self, columns, rows):
        self.kernel.ResizePseudoConsole(self.console, self.get_size(columns, rows))

    def close(self):
        console, self.console = self.console, None
        if console:
            self.kernel.ClosePseudoConsole(console)

    def wait(self):
        code = self.wintypes.DWORD()
        self.kernel.WaitForSingleObject(self.process, 5000)
        self.kernel.GetExitCodeProcess(self.process, self.ctypes.byref(code))
        return code.value


def get_shell():
    if IS_WINDOWS:
        return [shutil.which('pwsh') or shutil.which('powershell') or os.environ.get('COMSPEC', 'cmd.exe')]
    shell = os.environ.get('SHELL') or '/bin/sh'
    return [shell, '-l'] if sys.platform == 'darwin' else [shell]


def get_folder(path):
    folder = to_local(path) if path else os.getcwd()
    return folder if os.path.isdir(folder) else os.path.expanduser('~')


# endregion

# region Server

class Socket:
    """The side of a web socket that a server has."""

    def __init__(self, handler):
        self.reader, self.connection, self.lock = handler.rfile, handler.connection, threading.Lock()

    def send(self, data):
        payload = data if isinstance(data, bytes) else data.encode()
        head = bytes([0x82 if isinstance(data, bytes) else 0x81])
        size = len(payload)
        head += bytes([size]) if size < 126 else b'\x7e' + struct.pack('>H', size) if size < 65536 else b'\x7f' + struct.pack('>Q', size)
        with self.lock:
            self.connection.sendall(head + payload)

    def close(self, code=1000):
        try:
            with self.lock:
                self.connection.sendall(b'\x88\x02' + struct.pack('>H', code))
        except OSError:
            pass

    def read(self, size):
        data = self.reader.read(size)
        if len(data) < size:
            raise ConnectionError()
        return data

    def __iter__(self):
        """The messages of the other side, until it closes."""
        message = b''
        try:
            while True:
                first, second = self.read(2)
                size = second & 0x7f
                size = struct.unpack('>H', self.read(2))[0] if size == 126 else struct.unpack('>Q', self.read(8))[0] if size == 127 else size
                if size > 1 << 28 or not second & 0x80:
                    return
                mask, data = self.read(4), self.read(size)
                data = (int.from_bytes(data, 'little') ^ int.from_bytes((mask * (size // 4 + 1))[:size], 'little')).to_bytes(size, 'little')
                kind = first & 0x0f
                if kind == 8:
                    return
                if kind == 9:
                    with self.lock:
                        self.connection.sendall(bytes([0x8a, len(data)]) + data)
                elif kind != 10:
                    message += data
                    if first & 0x80:
                        yield message
                        message = b''
        except OSError:
            return


class Handler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    key = ''
    origin = ''

    def log_message(self, *_):
        pass

    # Only the page of the site gets in, and only with the key. With the name of the host, a page elsewhere cannot pretend to
    # be on this computer
    def is_allowed(self, key):
        host = (self.headers.get('Host') or '').rsplit(':', 1)[0]
        return self.headers.get('Origin') == self.origin and host in ('127.0.0.1', 'localhost') and hmac.compare_digest(key.encode(), self.key.encode())

    def answer(self, status, body=b'', kind='application/json'):
        body = body if isinstance(body, bytes) else json.dumps(body).encode()
        self.send_response(status)
        self.send_header('Content-Type', kind)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Access-Control-Allow-Origin', self.origin)
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header('Access-Control-Allow-Origin', self.origin)
        self.send_header('Access-Control-Allow-Methods', 'GET, PUT, POST')
        self.send_header('Access-Control-Allow-Headers', 'Authorization, Content-Type')
        self.send_header('Access-Control-Allow-Private-Network', 'true')
        self.send_header('Access-Control-Max-Age', '7200')
        self.end_headers()

    def do_GET(self):
        url = urlsplit(self.path)
        query = {name: values[0] for name, values in parse_qs(url.query, keep_blank_values=True).items()}
        if url.path == '/version':
            return self.answer(200, VERSION.encode(), 'text/plain')
        if url.path == '/vscode-remote-resource':  # the page tries its key here, as with the other server
            return self.answer(404 if self.is_allowed(query.get('tkn', '')) else 403)
        if 'websocket' in (self.headers.get('Upgrade') or '').lower():
            return self.open_socket(url.path, query)
        return self.run(url.path, query)

    do_PUT = do_POST = do_GET

    def run(self, path, query):
        body = self.rfile.read(int(self.headers.get('Content-Length') or 0))
        if not self.is_allowed((self.headers.get('Authorization') or '').replace('Bearer ', '', 1)):
            return self.answer(403)
        action = getattr(self, 'on_%s' % path.strip('/').replace('-', '_'), None)
        if not action:
            return self.answer(404)
        try:
            result = action(query, body)
        except (OSError, ValueError, re.error) as error:
            return self.answer(400, {'code': get_error_code(error), 'message': str(error)})
        return self.answer(200, result, 'application/octet-stream' if isinstance(result, bytes) else 'application/json')

    def on_info(self, *_):
        return {
            'platform': sys.platform,
            'name': os.uname().nodename if hasattr(os, 'uname') else os.environ.get('COMPUTERNAME', ''),
            'folder': to_uri_path(os.getcwd()),
            'home': to_uri_path(os.path.expanduser('~')),
            'shell': os.path.splitext(os.path.basename(get_shell()[0]))[0],
            'clangd': bool(shutil.which('clangd')),
        }

    def on_stat(self, query, _):
        return get_stat(to_local(query['path']))

    def on_list(self, query, _):
        return list_folder(to_local(query['path']))

    def on_read(self, query, _):
        with open(to_local(query['path']), 'rb') as file:
            return file.read()

    def on_write(self, query, body):
        return write_file(to_local(query['path']), body, query.get('create') == 'true', query.get('overwrite') == 'true')

    def on_create_folder(self, query, _):
        return os.makedirs(to_local(query['path']))

    def on_delete(self, query, _):
        return delete(to_local(query['path']), query.get('recursive') == 'true')

    def on_rename(self, query, _):
        return rename(to_local(query['path']), to_local(query['target']), query.get('overwrite') == 'true')

    def open_socket(self, path, query):
        accepted = {'/terminal': self.run_terminal, '/language-server': self.run_language_server, '/watch': self.watch, '/search': self.search}.get(path)
        if not accepted or not self.is_allowed(query.get('key', '')):
            return self.answer(403)
        self.close_connection = True
        self.send_response(101)
        self.send_header('Upgrade', 'websocket')
        self.send_header('Connection', 'Upgrade')
        self.send_header('Sec-WebSocket-Accept', base64.b64encode(hashlib.sha1((self.headers['Sec-WebSocket-Key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').encode()).digest()).decode())
        self.end_headers()
        self.wfile.flush()
        accepted(Socket(self), query)

    def run_terminal(self, socket, query):
        """Bytes are the output of the shell, texts are what the page asks for or gets told."""
        environment = {**os.environ, 'TERM': 'xterm-256color', 'COLORTERM': 'truecolor', 'TERM_PROGRAM': 'vscode'}
        environment.setdefault('LANG', 'en_US.UTF-8')
        try:
            terminal = (WindowsTerminal if IS_WINDOWS else UnixTerminal)(get_shell(), get_folder(query.get('folder')), environment, int(query['columns']), int(query['rows']))
        except OSError as error:
            socket.send(json.dumps({'error': str(error)}))
            return socket.close()

        def send_output():
            try:
                for data in iter(terminal.read, b''):
                    socket.send(data)
                socket.send(json.dumps({'exitCode': terminal.wait()}))
            except OSError:
                terminal.wait()  # the page is gone
            socket.close()

        threading.Thread(target=send_output, daemon=True).start()
        for message in socket:
            request = json.loads(message)
            try:
                if 'input' in request:
                    terminal.write(request['input'].encode())
                else:
                    terminal.resize(request['columns'], request['rows'])
            except OSError:
                break
        terminal.close()

    def run_language_server(self, socket, query):
        """Passes the messages of the language server protocol on, without their headers."""
        command = json.loads(query['command'])
        try:
            process = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, cwd=get_folder(query.get('folder')))
        except OSError:
            return socket.close(4004)

        def send_messages():
            try:
                while True:
                    size = 0
                    for line in iter(process.stdout.readline, b'\r\n'):
                        if not line:
                            return socket.close()
                        if line.lower().startswith(b'content-length:'):
                            size = int(line.split(b':')[1])
                    socket.send(process.stdout.read(size).decode())
            except OSError:
                pass

        threading.Thread(target=send_messages, daemon=True).start()
        try:
            for message in socket:
                process.stdin.write(b'Content-Length: %d\r\n\r\n' % len(message) + message)
                process.stdin.flush()
        except OSError:
            pass
        process.kill()
        process.wait()

    def watch(self, socket, _):
        """The page tells which folders it shows, and gets told what changes in them."""
        folders, is_open = {}, [True]

        def look(folder):
            try:
                with os.scandir(to_local(folder)) as items:
                    result = {}
                    for item in items:
                        try:
                            info = item.stat()
                            result[item.name] = None if stat.S_ISDIR(info.st_mode) else (info.st_mtime_ns, info.st_size)
                        except OSError:
                            result[item.name] = None
                    return result
            except OSError:
                return {}

        def send_changes():
            while is_open[0]:
                time.sleep(1)
                changes = []
                for folder, before in list(folders.items()):
                    after = look(folder)
                    prefix = folder.rstrip('/') + '/'
                    changes += [[2, prefix + name] for name in after if name not in before]
                    changes += [[3, prefix + name] for name in before if name not in after]
                    changes += [[1, prefix + name] for name in after if name in before and after[name] != before[name]]
                    if folder in folders:
                        folders[folder] = after
                if changes:
                    try:
                        socket.send(json.dumps(changes))
                    except OSError:
                        return

        threading.Thread(target=send_changes, daemon=True).start()
        for message in socket:
            wanted = json.loads(message)[:1000]
            for folder in [folder for folder in folders if folder not in wanted]:
                del folders[folder]
            for folder in wanted:
                if folder not in folders:
                    folders[folder] = look(folder)
        is_open[0] = False

    def search(self, socket, _):
        """One request, whose results come as soon as they are found. The page closes the socket to stop it."""
        is_closed = threading.Event()
        for message in socket:
            query = json.loads(message)

            def send_results(query=query):
                try:
                    if query['kind'] == 'files':
                        socket.send(json.dumps(search_files(query, is_closed.is_set)))
                    else:
                        results, sent = [], time.monotonic()
                        for result in search_text(query, is_closed.is_set):
                            results.append(result)
                            if len(results) >= 200 or time.monotonic() - sent > 0.2:
                                socket.send(json.dumps(results))
                                results, sent = [], time.monotonic()
                        socket.send(json.dumps(results))
                except (OSError, re.error):
                    pass
                socket.close()

            threading.Thread(target=send_results, daemon=True).start()
        is_closed.set()


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = not IS_WINDOWS  # there, it would let two servers have the same port

    def handle_error(self, *_):
        pass  # the page is gone


# endregion

def main():
    site = (sys.argv[1] if len(sys.argv) > 1 else SITE).rstrip('/')
    address = urlsplit(site)
    if address.scheme not in ('https', 'http') or not address.netloc:
        sys.exit('Pass the address of the site: curl -fsSL <site>/connect.py | python3 - <site>')
    port = int(os.environ.get('SERVER_PORT') or 8000)
    symbols = ''.join(secrets.choice(KEY_SYMBOLS) for _ in range(16))
    Handler.key = '-'.join(symbols[i:i + 4] for i in range(0, 16, 4))
    Handler.origin = '%s://%s' % (address.scheme, address.netloc)
    try:
        server = Server(('127.0.0.1', port), Handler)
    except OSError:
        sys.exit('Port %d is taken. If this runs already, use the link there or stop it with Ctrl+C. SERVER_PORT sets another port.' % port)

    def style(code, text):
        return '\x1b[%sm%s\x1b[0m' % (code, text) if sys.stdout.isatty() and not os.environ.get('NO_COLOR') else text

    print('''
Open this link in the browser:

  %s

Or choose Connect to Computer at the bottom of the site, and enter:

  Address  %s
  Key      %s

It opens the folder %s
Whoever has the key can use the files and terminals of this computer. The next start makes a new one.
Ctrl+C stops it.
''' % (style('4;36', '%s/#connect=%s&tkn=%s' % (site, quote('127.0.0.1:%d' % port, safe=''), Handler.key)), style('1', '127.0.0.1:%d' % port), style('1', Handler.key), os.getcwd()), flush=True)
    signal.signal(signal.SIGTERM, lambda *_: sys.exit())
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == '__main__':
    main()
