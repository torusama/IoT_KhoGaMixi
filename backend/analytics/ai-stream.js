'use strict';
const {AppError}=require('../logic/errors');
async function readCompletion(response){
  if(!response.headers?.get('content-type')?.includes('text/event-stream'))return response.json();
  if(!response.body)throw new AppError('AI_INVALID_RESPONSE','Chưa đọc được phản hồi AI. Bạn thử lại nhé.',502);
  const decoder=new TextDecoder(),content=[],result={choices:[]};let buffer='',data=[],finish=null,done=false,bytes=0;
  const event=()=>{
    if(!data.length)return;const text=data.join('\n');data=[];
    if(text==='[DONE]'){done=true;return;}
    const frame=JSON.parse(text);if(frame.error)throw new AppError('AI_UNAVAILABLE','Dịch vụ AI chưa hoàn tất đánh giá. Bạn thử lại nhé.',503);
    if(frame.usage)result.usage=frame.usage;
    for(const choice of frame.choices||[]){
      if((choice.index??0)!==0)continue;
      if(typeof choice.delta?.content==='string')content.push(choice.delta.content);
      if(choice.finish_reason)finish=choice.finish_reason;
      // Reasoning deltas are deliberately ignored, never persisted or rendered.
    }
  };
  const line=text=>{if(text.endsWith('\r'))text=text.slice(0,-1);if(text==='')event();else if(text.startsWith('data:'))data.push(text.slice(5).replace(/^ /,''));};
  for await(const chunk of response.body){
    bytes+=chunk.byteLength;if(bytes>4194304)throw new AppError('AI_INVALID_RESPONSE','Phản hồi AI vượt giới hạn xử lý. Bạn thử lại nhé.',502);
    buffer+=decoder.decode(chunk,{stream:true});let end;
    while((end=buffer.indexOf('\n'))>=0){line(buffer.slice(0,end));buffer=buffer.slice(end+1);if(done)break;}
    if(done)break;
  }
  buffer+=decoder.decode();if(buffer.trim())line(buffer);event();
  result.choices=[{index:0,finish_reason:finish,message:{content:content.join('')}}];return result;
}
module.exports={readCompletion};
