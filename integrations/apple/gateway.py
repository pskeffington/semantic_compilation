#!/usr/bin/env python3
"""Loopback-only FM Chat / P01 connectivity demonstration."""
import json
import time
import uuid
import argparse
import tempfile
from pathlib import Path
from http.server import BaseHTTPRequestHandler, HTTPServer

ROOT = Path(__file__).resolve().parents[2]
MODEL = 'aqc-local'
MODE = 'diagnostic'


def answer_query(query):
    if MODE == 'diagnostic':
        return compile_query(query)
    from adapter import execute
    result = execute(query)
    if result.get('status') != 'EXECUTED_UNVERIFIED' or result.get('package_integrity_verified') is not True:
        raise RuntimeError('Unexpected execution status')
    answers = ['Apple Intelligence research output — EXECUTED_UNVERIFIED',
               'Package integrity verified; semantic correctness not verified.']
    for task_id, item in result['results'].items():
        answers.append(f'{task_id}:\n{item["response"]}')
    return '\n\n'.join(answers)


def compile_query(query):
    from adapter import compiler
    package = compiler(['compile', '--model', 'local_generic', '--profile', 'balanced', '--format', 'json'], query)
    if package['state'] != 'sealed':
        raise ValueError('Package not sealed')
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / 'package.json'
        path.write_text(json.dumps(package), encoding='utf-8')
        result = compiler(['verify-package', str(path)])
    if result.get('integrity_verified') is not True:
        raise ValueError('Package integrity failure')
    return ('AQC backend connected.\n'
            f'P01 compilation: sealed\nPackage integrity: verified\n'
            f'Atomic tasks: {len(package["tasks"])}\n'
            f'SHA-256: {package["integrity"]["package_sha256"]}\n'
            'Mode: connectivity demonstration; no AI inference or semantic correctness verification performed.')


class Gateway(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(150)

    def send_json(self, status, data):
        body = json.dumps(data).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == '/health':
            self.send_json(200, {'status': 'ok', 'mode': MODE})
        elif self.path == '/v1/models':
            self.send_json(200, {'object': 'list', 'data': [{'id': MODEL, 'object': 'model', 'created': 0, 'owned_by': 'local-aqc'}]})
        else:
            self.send_json(404, {'error': {'message': 'Unknown endpoint'}})

    def do_POST(self):
        if self.path != '/v1/chat/completions':
            return self.send_json(404, {'error': {'message': 'Unknown endpoint'}})
        try:
            size = int(self.headers.get('Content-Length', '0'))
            if not 0 < size <= 262144:
                raise ValueError('Invalid request size')
            data = json.loads(self.rfile.read(size))
            if data.get('model') != MODEL:
                raise ValueError('Unknown model')
            messages = data['messages']
            query = next(m['content'] for m in reversed(messages) if m['role'] == 'user')
            if not isinstance(query, str) or not query.strip() or len(query) > 32768:
                raise ValueError('Expected a nonempty text query of at most 32768 characters')
        except (ValueError, TypeError, KeyError, StopIteration, AttributeError):
            return self.send_json(400, {'error': {'message': 'Invalid text chat request'}})
        try:
            answer = answer_query(query)
        except Exception as exc:
            print('Compilation failed:', type(exc).__name__, flush=True)
            return self.send_json(502, {'error': {'message': 'Backend compilation, verification or inference failed'}})
        base = {'id': 'chatcmpl-' + uuid.uuid4().hex, 'created': int(time.time()), 'model': MODEL}
        if data.get('stream') is True:
            self.send_response(200)
            self.send_header('Content-Type', 'text/event-stream')
            self.send_header('Cache-Control', 'no-cache')
            self.end_headers()
            for delta, finish in [({'role': 'assistant', 'content': ''}, None), ({'content': answer}, None), ({}, 'stop')]:
                chunk = dict(base, object='chat.completion.chunk', choices=[{'index': 0, 'delta': delta, 'finish_reason': finish}])
                self.wfile.write(('data: ' + json.dumps(chunk) + '\n\n').encode())
            self.wfile.write(b'data: [DONE]\n\n')
            self.wfile.flush()
        else:
            self.send_json(200, dict(base, object='chat.completion', choices=[{'index': 0, 'message': {'role': 'assistant', 'content': answer}, 'finish_reason': 'stop'}]))


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--mode', choices=['diagnostic', 'inference'], default='diagnostic')
    MODE = parser.parse_args().mode
    print(f'AQC gateway ({MODE}): http://127.0.0.1:8788/v1', flush=True)
    HTTPServer(('127.0.0.1', 8788), Gateway).serve_forever()
