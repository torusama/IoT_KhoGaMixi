'use strict';
class LiveClient {
  constructor({ deviceId, uid, fetchImpl = fetch, onFrame, onUnauthorized }) {
    Object.assign(this,{deviceId,uid,fetchImpl,onFrame,onUnauthorized});
    this.stopped=false;
    this.controller=new AbortController();
  }
  async run() {
    while (!this.stopped) {
      let wait=100, reader;
      try {
        const response=await this.fetchImpl(`/spt/account/api/v1/devices/${encodeURIComponent(this.deviceId)}/live`,{
          signal:this.controller.signal,headers:{'X-SPT-Account':this.uid,Accept:'text/event-stream'},cache:'no-store'
        });
        if (response.status===401) { this.onUnauthorized();this.stop();return; }
        if (!response.ok || !response.headers.get('content-type')?.startsWith('text/event-stream')) throw Error('Live unavailable');
        reader=response.body.getReader();
        const decoder=new TextDecoder();let buffer='';
        while(!this.stopped) {
          const {value,done}=await reader.read();if(done)break;
          buffer+=decoder.decode(value,{stream:true}).replace(/\r/g,'');
          if(buffer.length>32768)throw Error('Live buffer exceeded');
          let end;
          while((end=buffer.indexOf('\n\n'))>=0){
            const block=buffer.slice(0,end);buffer=buffer.slice(end+2);
            if(!block.startsWith('event: pose\n'))continue;
            const data=block.split('\n').filter(line=>line.startsWith('data: ')).map(line=>line.slice(6)).join('\n');
            if(data&&!this.stopped)this.onFrame(JSON.parse(data));
          }
        }
      } catch (_) { wait=1000; }
      finally { if(reader){await reader.cancel().catch(()=>{});reader.releaseLock();} }
      if(!this.stopped)await new Promise(resolve=>{this.wake=resolve;this.retry=setTimeout(resolve,wait);});
    }
  }
  stop(){this.stopped=true;this.controller.abort();clearTimeout(this.retry);this.wake?.();}
}
module.exports={LiveClient};
