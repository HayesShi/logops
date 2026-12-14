import sys, tempfile, threading, json, urllib.request as u
from pathlib import Path
sys.path.insert(0,str(Path.cwd()))
import assistant as a
a.state={"limits":a.limits.copy(),"alerts":[],"audit":[]}
from unittest.mock import Mock
with tempfile.TemporaryDirectory() as folder:
 a.state_path=Path(folder)/'state.json'
 a.prefix='/agent/admin/'
 a.chat=Mock(return_value={'content':'ok'})
 a.key='mock'
 server=a.ThreadingHTTPServer(('127.0.0.1',0),a.Handler)
 a.host='127.0.0.1:'+str(server.server_port)
 threading.Thread(target=server.serve_forever,daemon=True).start()
 origin='http://'+a.host
 admin=origin+a.prefix
 def send(base,action,route='station'):
  req=u.Request(base+route,json.dumps(action).encode(),{'Content-Type':'application/json','Origin':origin})
  return json.load(u.urlopen(req,timeout=5))
 guest=send(admin,dict(action='grant',role='访客',name='test1'))['link']
 op=send(admin,dict(action='grant',role='运维员',name='test2'))['link']
 assert send(guest,{'q':'重启网页'},'task')['message']=='权限不足'
 assert send(op,{'q':'disconnect'},'connect')['message']=='权限不足'
 assert send(op,dict(action='limits',limits=a.limits))['error']=='权限不足'
 assert send(admin,dict(action='limits',limits=dict(a.limits,CPU=89)))['ok']
 data=dict(time=123,cpu=90,memory=10,disk=15,services={'web':'healthy'})
 a.observe(data,[]);a.observe(data,[])
 assert len(a.state['alerts'])==1
 item=a.state['alerts'][0]
 for action in ['ack','work']:assert send(op,dict(action=action,id=item['id']))['ok']
 a.observe(dict(data,cpu=5,time=124),[])
 assert item['status']=='已恢复'
 assert not json.load(u.urlopen(guest+'station'))['audit']
 send(admin,{'action':'revoke','id':next(iter(a.grants.values()))['id']})
 try:u.urlopen(guest+'station');raise AssertionError()
 except u.HTTPError as err:assert err.code==404
 assert send(admin,{'q':'[100,2,4,5]'},'diagnose')['message']=='ok'
 assert a.chat.call_count==1
 print('PASS guest operator admin, revoke, thresholds, dedup, ack, work, recovery, mocked diagnostic, audit',len(a.state['audit']))
 server.shutdown()
