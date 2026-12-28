"""A stand-in for a PRTG server, for trying the app without one.
Usage: fake-prtg.py PORT CERT.pem KEY.pem     API key: demo-key
/set?id=50001&s=5 changes a sensor's status, /set?broken=1 makes PRTG fail."""
import http.server, json, math, ssl, sys, time, os, urllib.parse
items = json.load(open(os.path.join(os.path.dirname(__file__), '../server/seed.json'), encoding='utf8'))['items']
S = {50015: (5, 'No response from radio', 840), 50027: (5, 'Request timed out', 2820), 50032: (4, 'Running on battery', 0), 50018: (4, 'Response time above 150 ms', 0),
     50024: (13, 'Down, acknowledged: ceiling work', 78600), 50036: (10, 'Unusual response time for this hour', 0), 50033: (7, 'Paused by user', 0), 50030: (7, 'Paused by user', 0)}
since, broken, hist = {k: time.time() - v[2] for k, v in S.items()}, False, 0
by = {i['id']: i for i in items}
extra = range(20001, 21221)
def value(i, id):
    t = i['type'] if i else 'ping'
    if i and i['section'] == 'ups': return f'{96 + id % 5} %'
    if t == 'traffic': return f'{40 + id % 320},{id % 1000:03d} kbit/s'
    return f'{1 + id % 9} msec'
class H(http.server.BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    def out(s, code, b, kind='application/json'):
        s.send_response(code); s.send_header('Content-Type', kind); s.send_header('Content-Length', str(len(b))); s.end_headers(); s.wfile.write(b)
    def do_GET(s):
        global broken, hist
        u = urllib.parse.urlparse(s.path); q = dict(urllib.parse.parse_qsl(u.query))
        if u.path == '/set':
            if 'broken' in q: broken = q['broken'] == '1'
            if 'id' in q: S[int(q['id'])] = (int(q['s']), q.get('m', 'Request timed out' if q['s'] == '5' else 'OK'), 0); since[int(q['id'])] = time.time() - int(q.get('ago', 0))
            return s.out(200, b'{}')
        if u.path == '/stats': return s.out(200, json.dumps({'history': hist}).encode())
        if u.path == '/sensor.htm': return s.out(200, b'PRTG sensor page', 'text/html')
        if s.headers.get('Authorization') != 'Bearer demo-key': return s.out(401, b'Unauthorized', 'text/html')
        if broken: return s.out(503, b'Busy', 'text/html')
        if u.path == '/api/status.json': return s.out(200, b'{"Version":"26.4.120.1234+"}')
        if u.path == '/api/table.json':
            rows = []
            for id in sorted(by.keys() | set(extra)):
                i = by.get(id); st, m, _ = S.get(id, (3, 'OK', 0))
                rows.append({'objid': id, 'parentid': 2001 if i else id // 10, 'sensor': (i['label'] if i else f'Ping {id}'), 'device': (i['place'] if i else 'Other device'), 'type': 'Ping', 'status_raw': st, 'lastvalue': value(i, id) if st != 5 else 'No data', 'message_raw': m, 'downtimesince_raw': time.time() - since[id] if st == 5 else ''})
            a = int(q.get('start', 0)); return s.out(200, json.dumps({'treesize': len(rows), 'sensors': rows[a:a + int(q['count'])]}).encode())
        if u.path == '/api/historicdata.json':
            hist += 1; i = by.get(int(q['id'])); start = time.time() // 1800 * 1800 - 47 * 1800; rows = []
            for k in range(48):
                t = start + k * 1800; w = 0.5 + 0.5 * math.sin((t % 86400) / 86400 * 6.28 + k * .3)
                r = {'datetime': 'x', 'datetime_raw': t / 86400 + 25569}
                if i and i['type'] == 'traffic': r |= {'Traffic In (volume)': w * 9e9, 'Traffic In (speed)': w * 2e7, 'Traffic Total (volume)': w * 1e10, 'Traffic Total (speed)': w * 3e7}
                elif i and i['section'] == 'ups': r |= {'Battery Temperature': 24 + w, 'Battery Charge': 96 + 4 * w}
                else: r |= {'Ping Time': 3 + 5 * w, 'Packet Loss': 0}
                rows.append(r | {'Downtime': 0, 'coverage': '100 %', 'coverage_raw': 10000})
            return s.out(200, json.dumps({'histdata': rows}).encode())
        s.out(404, b'{}')
    def log_message(*a): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', int(sys.argv[1])), H)
c = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); c.load_cert_chain(sys.argv[2], sys.argv[3]); srv.socket = c.wrap_socket(srv.socket, server_side=True)
srv.serve_forever()
