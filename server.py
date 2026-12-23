"""Local Sevan website. Run: python server.py (Python 3.8 or later)."""
import argparse
from datetime import date, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import math
from pathlib import Path
from threading import Timer
from urllib.parse import urlsplit
import webbrowser

ROOT = Path(__file__).resolve().parent
MODEL = json.loads((ROOT / "data" / "interactive_model.json").read_text(encoding="utf-8"))
KEYS = ("water_temp_C", "phosphorus_mg_L", "total_biomass_mg_L")

def predict(payload):
    if not isinstance(payload, dict) or not isinstance(payload.get("date"),str):
        raise ValueError("Մուտքագրիր ամսաթիվը YYYY-MM-DD ձևով։")
    day = date.fromisoformat(payload["date"])
    if day.isoformat() != payload["date"]:
        raise ValueError("Ամսաթվի սպասվող ձևը YYYY-MM-DD է։")
    values = [(day-date(day.year,5,1)).days]
    for key in KEYS:
        value = payload.get(key)
        if type(value) not in (int,float) or not math.isfinite(value):
            raise ValueError("Բոլոր երեք չափումները պետք է լինեն թվեր։")
        values.append(value)
    for i,value in enumerate(values):
        if not MODEL["minimum"][i] <= value <= MODEL["maximum"][i]:
            raise ValueError("Այս արժեքները դուրս են ուսուցման տվյալների ընդգրկած միջակայքից։")
    logit=MODEL["intercept"] + sum((x-m)/s*w for x,m,s,w in
        zip(values,MODEL["mean"],MODEL["scale"],MODEL["coefs"]))
    return {"probability":1/(1+math.exp(-logit)),"target_date":(day+timedelta(days=3)).isoformat()}

class Site(BaseHTTPRequestHandler):
    def send_body(self,code,data,kind):
        self.send_response(code)
        self.send_header("Content-Type",kind)
        self.send_header("Content-Length",str(len(data)))
        self.send_header("Cache-Control","no-store")
        self.end_headers()
        self.wfile.write(data)
    def json_reply(self,code,obj):
        self.send_body(code,json.dumps(obj,ensure_ascii=False).encode(),"application/json; charset=utf-8")
    def do_GET(self):
        path=urlsplit(self.path).path
        if path in ("/","/Sevan.html"):
            self.send_body(200,(ROOT/"Sevan.html").read_bytes(),"text/html; charset=utf-8")
        elif path=="/api/health":
            self.json_reply(200,{"service":"sevan-local-v1"})
        else:
            self.send_error(404)
    def do_POST(self):
        if urlsplit(self.path).path!="/api/predict":
            self.send_error(404)
            return
        try:
            size=int(self.headers.get("Content-Length","0"))
            if size<=0 or size>65536:
                raise ValueError("Հարցման չափը սխալ է։")
            data=json.loads(self.rfile.read(size))
            reply=predict(data)
        except (ValueError,TypeError,OverflowError) as error:
            self.json_reply(400,{"error":str(error)})
            return
        self.json_reply(200,reply)

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--port",type=int,default=8765)
    parser.add_argument("--no-browser",action="store_true")
    args=parser.parse_args()
    try:
        server=ThreadingHTTPServer(("127.0.0.1",args.port),Site)
    except OSError:
        if args.port!=8765: raise
        server=ThreadingHTTPServer(("127.0.0.1",0),Site)
    with server:
        url="http://127.0.0.1:"+str(server.server_address[1])+"/"
        print("Sevan website: "+url+"   (Ctrl+C to stop)",flush=True)
        if not args.no_browser:
            Timer(.3,webbrowser.open,args=(url,)).start()
        try: server.serve_forever()
        except KeyboardInterrupt: pass
if __name__=="__main__":
    main()
