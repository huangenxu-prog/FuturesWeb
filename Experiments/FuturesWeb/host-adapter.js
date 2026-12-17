// Browser-only adapter for the existing WKWebView transport callback.
'use strict';
window.webkit ??= {};
window.webkit.messageHandlers ??= {};
window.webkit.messageHandlers.qihuiVela={postMessage(message){
 if(message.type==='error')window.parent.postMessage({...message,qihuiWeb:true},location.origin);
}};
