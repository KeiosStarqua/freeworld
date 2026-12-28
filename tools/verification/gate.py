"""Evidence inventory only. This tool never authorizes deployment."""
import argparse,csv,hashlib,pathlib,sys
root=pathlib.Path(__file__).resolve().parents[2]
levels=['local','pilot','canary','broad']
p=argparse.ArgumentParser()
p.add_argument('--profile',choices=['open','stewarded'],required=True)
p.add_argument('--tier',choices=levels,required=True)
p.add_argument('--build',required=True,help='Release manifest SHA-256 in lowercase hex')
p.add_argument('--results',type=pathlib.Path,required=True)
args=p.parse_args()
def valid(s):
    return len(s)==64 and all(c in '0123456789abcdef' for c in s)
if not valid(args.build):p.error('Invalid manifest digest')
def index(file):
    with file.open(encoding='utf-8-sig',newline='') as inp:
        rows=list(csv.DictReader(inp))
    result={r['id']:r for r in rows}
    if len(result)!=len(rows):p.error('Duplicate result IDs')
    return result
checks=index(root/'verification/acceptance/acceptance.csv')
observations=index(args.results)
if observations.keys()-checks.keys():p.error('Unknown scenario IDs')
need=[i for i,r in checks.items() if r['profile'] in ('both',args.profile) and levels.index(r['tier'])<=levels.index(args.tier)]
blocked=0
for i in need:
    o=observations.get(i,{})
    status=o.get('status','UNTESTED').strip().upper()
    if status=='PASS':
        dest=args.results.resolve().parent
        evidence=(dest/o.get('evidence','')).resolve()
        if o.get('build')!=args.build or o.get('profile')!=args.profile:status='WRONG BUILD OR PROFILE'
        elif not o.get('reviewer','').strip() or not o.get('observed','').strip():status='MISSING REVIEW'
        elif not evidence.is_relative_to(dest) or not evidence.is_file() or not evidence.stat().st_size:status='MISSING EVIDENCE'
        elif hashlib.sha256(evidence.read_bytes()).hexdigest()!=o.get('sha256'):status='EVIDENCE MISMATCH'
    if status!='PASS':
        blocked+=1
        print(i,checks[i]['owner'],status)
print(len(need)-blocked,'/',len(need),'evidence records present and matched')
print('NO-GO' if blocked else 'EVIDENCE COMPLETE — HUMAN REVIEW REQUIRED')
sys.exit(1 if blocked else 0)
