"""Opt-in native TqSdk control. SDK output and credentials never leave this process."""
from contextlib import redirect_stdout, redirect_stderr
import io
import os

from gateway import startup_error

def main():
    user=os.environ.pop("TQ_TEST_USER","").strip()
    password=os.environ.pop("TQ_TEST_PASSWORD","")
    if not user or not password:
        raise SystemExit("QH_NATIVE_TEST_SECRETS_MISSING")
    phase="connect"
    api=None
    out=io.StringIO()
    report=[]
    code=None
    with redirect_stdout(out), redirect_stderr(out):
        try:
            from tqsdk import TqApi, TqAuth, TqSim
            api=TqApi(account=TqSim(),auth=TqAuth(user,password))
            report.append("QH_NATIVE_SDK_CONNECTED")
            phase="catalog"
            codes=list(api.query_quotes(ins_class="FUTURE",exchange_id="DCE",expired=False))
            if not codes:
                raise RuntimeError("empty SDK catalog")
            report.append("QH_NATIVE_CATALOG_OK")
            sample=next((x for x in codes if x in {"DCE.v2705","DCE.p2703"}),codes[0])
            df=api.query_symbol_info([sample])
            if df.empty:
                raise RuntimeError("incomplete SDK contract metadata")
            report.append("QH_NATIVE_CONTRACT_META_OK")
        except Exception as exc:
            code="QH_NATIVE_BLOCKED_"+phase.upper()+"_"+startup_error(phase,exc)
        finally:
            if api is not None:
                try:
                    api.close()
                except Exception:
                    pass
    for item in report:
        print(item,flush=True)
    if code:
        raise SystemExit(code)

if __name__=="__main__":
    main()
