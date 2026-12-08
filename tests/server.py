# Test server: serves renderer/ and stands in for the Electron main process (read, compile, figures).
import http.server, json, os, subprocess, tempfile, base64, sys, re
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'renderer')
DECKS = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'decks')
class H(http.server.SimpleHTTPRequestHandler):
    def __init__(s, *a, **k): super().__init__(*a, directory=ROOT, **k)
    def log_message(s, *a): pass
    def _json(s, o):
        b = json.dumps(o).encode(); s.send_response(200); s.send_header('content-type', 'application/json'); s.send_header('content-length', str(len(b))); s.end_headers(); s.wfile.write(b)
    def do_POST(s):
        n = int(s.headers['content-length']); body = json.loads(s.rfile.read(n))
        if s.path == '/read':
            p = os.path.join(DECKS, body['path']); return s._json({'path': p, 'name': body['path'], 'text': open(p).read()})
        if s.path == '/save':
            open(body['path'], 'w').write(body['text']); return s._json({'path': body['path']})
        if s.path == '/fig':
            for ext in ['', '.pdf', '.png', '.jpg']:
                p = os.path.join(DECKS, body['file'] + ext)
                if os.path.isfile(p):
                    mime = {'.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg'}[os.path.splitext(p)[1]]
                    return s._json({'mime': mime, 'data': base64.b64encode(open(p, 'rb').read()).decode()})
            return s._json({'missing': True, 'why': 'not found'})
        if s.path == '/compile':
            d = tempfile.mkdtemp(); f = os.path.join(d, 'job.tex'); open(f, 'w').write(body['text'])
            runs = 2 if body.get('full') else 1
            for _ in range(runs):
                r = subprocess.run(['pdflatex', '-interaction=nonstopmode', '-file-line-error', '-output-directory=' + d, f], cwd=DECKS, capture_output=True, text=True, timeout=120)
            log = open(os.path.join(d, 'job.log'), errors='replace').read() if os.path.exists(os.path.join(d, 'job.log')) else ''
            pdf = os.path.join(d, 'job.pdf')
            errs = [{'file': 'job.tex', 'main': True, 'line': int(m.group(1)), 'msg': m.group(2)} for m in re.finditer(r'job\.tex:(\d+): (.*)', log)]
            return s._json({'ok': r.returncode == 0, 'pdf': base64.b64encode(open(pdf, 'rb').read()).decode() if os.path.exists(pdf) else None, 'log': log, 'errors': errs, 'warnings': [], 'seconds': 1.0})
http.server.ThreadingHTTPServer(('127.0.0.1', int(sys.argv[1]) if len(sys.argv) > 1 else 8765), H).serve_forever()
