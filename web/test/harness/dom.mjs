// Minimal DOM good enough for react-dom/client in node (offline, no deps).
class Ev { constructor(type, init={}) { this.type = type; Object.assign(this, init); this.defaultPrevented = false; this._stop = false; } preventDefault(){ this.defaultPrevented = true; } stopPropagation(){ this._stop = true; } }
class Node {
  constructor(type) { this.nodeType = type; this.childNodes = []; this.parentNode = null; this.listeners = {}; }
  get firstChild(){ return this.childNodes[0] ?? null; }
  get lastChild(){ return this.childNodes[this.childNodes.length-1] ?? null; }
  get nextSibling(){ const p=this.parentNode; if(!p) return null; return p.childNodes[p.childNodes.indexOf(this)+1] ?? null; }
  get previousSibling(){ const p=this.parentNode; if(!p) return null; const i=p.childNodes.indexOf(this); return i>0 ? p.childNodes[i-1] : null; }
  appendChild(c){ return this.insertBefore(c, null); }
  insertBefore(c, ref){ if (c.nodeType===11){ for (const k of [...c.childNodes]) this.insertBefore(k, ref); return c; } if (c.parentNode) c.parentNode.removeChild(c); const i = ref ? this.childNodes.indexOf(ref) : this.childNodes.length; this.childNodes.splice(i,0,c); c.parentNode=this; return c; }
  removeChild(c){ const i=this.childNodes.indexOf(c); if(i>=0){ this.childNodes.splice(i,1); c.parentNode=null; } return c; }
  addEventListener(t, f){ (this.listeners[t] ||= []).push(f); }
  removeEventListener(t, f){ this.listeners[t] = (this.listeners[t]||[]).filter(x=>x!==f); }
  dispatchEvent(e){ e.target ||= this; let n=this; while(n){ for (const f of [...(n.listeners[e.type]||[])]) f.call(n, e); if (e._stop) break; n = n.parentNode; } return !e.defaultPrevented; }
  contains(o){ while(o){ if(o===this) return true; o=o.parentNode; } return false; }
  get textContent(){ return this.nodeType===3 || this.nodeType===8 ? this.nodeValue : this.childNodes.map(c=>c.textContent).join(""); }
  set textContent(v){ if (this.nodeType===3||this.nodeType===8) this.nodeValue=v; else { this.childNodes.forEach(c=>c.parentNode=null); this.childNodes=[]; if(v) this.appendChild(document.createTextNode(v)); } }
}
class Text extends Node { constructor(v){ super(3); this.nodeValue=String(v); } }
class Comment extends Node { constructor(v){ super(8); this.nodeValue=String(v); } }
class Element extends Node {
  constructor(tag, ns){ super(1); this.tagName=tag.toUpperCase(); this.localName=tag; this.namespaceURI=ns||"http://www.w3.org/1999/xhtml"; this.attributes={}; this.style={ setProperty(k,v){this[k]=v;}, removeProperty(k){delete this[k];} }; this.className=""; }
  setAttribute(k,v){ this.attributes[k]=String(v); if(k==="value" && (this.localName==="input"||this.localName==="textarea")) this._value=String(v); if(k==="class") this.className=String(v); }
  getAttribute(k){ return k in this.attributes ? this.attributes[k] : null; }
  removeAttribute(k){ delete this.attributes[k]; }
  hasAttribute(k){ return k in this.attributes; }
  get children(){ return this.childNodes.filter(c=>c.nodeType===1); }
  get value(){ return this._value ?? this.attributes.value ?? ""; }
  set value(v){ this._value=String(v); }
  get disabled(){ return "disabled" in this.attributes; }
  focus(){ document.activeElement=this; }
  blur(){}
  click(){ if (this.disabled) return; this.dispatchEvent(new Ev("click", {bubbles:true})); }
  get innerHTML(){ return ""; }
  set innerHTML(v){ this.textContent = ""; }
  get ownerDocument(){ return document; }
  querySelectorAll(){ return []; }
  getBoundingClientRect(){ return {top:0,left:0,width:0,height:0,bottom:0,right:0}; }
}
class Doc extends Node {
  constructor(){ super(9); }
  createElement(t){ return new Element(t); }
  createElementNS(ns,t){ return new Element(t, ns); }
  createTextNode(v){ return new Text(v); }
  createComment(v){ return new Comment(v); }
  get documentElement(){ return this._html; }
  get body(){ return this._body; }
  get activeElement(){ return this._active ?? this._body; }
  set activeElement(v){ this._active=v; }
}
const document = new Doc();
document._html = document.createElement("html");
document._body = document.createElement("body");
document.appendChild(document._html); document._html.appendChild(document._body);
const storage = () => { const m = new Map(); return { getItem:k=>m.has(k)?m.get(k):null, setItem:(k,v)=>m.set(k,String(v)), removeItem:k=>m.delete(k), clear:()=>m.clear(), get length(){return m.size;} }; };
const window = {
  document, Event: Ev, HTMLElement: Element, HTMLIFrameElement: class {}, Node, Element,
  addEventListener(){}, removeEventListener(){},
  location: { href: "http://localhost:3000/", origin: "http://localhost:3000", search: "", pathname: "/", assign(){}, replace(){} },
  navigator: { userAgent: "node" },
  localStorage: storage(), sessionStorage: storage(),
  matchMedia: () => ({ matches:false, addEventListener(){}, removeEventListener(){}, addListener(){}, removeListener(){} }),
  getComputedStyle: () => ({ getPropertyValue: () => "" }),
  requestAnimationFrame: (f)=>setTimeout(f,16), cancelAnimationFrame: clearTimeout,
  setTimeout, clearTimeout, setInterval, clearInterval,
  scrollTo(){}, innerWidth: 1200, innerHeight: 800,
};
window.window = window; window.self = window;
Object.assign(globalThis, { window, document, Node, Element, Text, HTMLElement: Element, Event: Ev, localStorage: window.localStorage, sessionStorage: window.sessionStorage, IS_REACT_ACT_ENVIRONMENT: true });
if (!globalThis.navigator) Object.defineProperty(globalThis, "navigator", { value: window.navigator, configurable: true });
globalThis.getComputedStyle = window.getComputedStyle;
globalThis.requestAnimationFrame = window.requestAnimationFrame;
globalThis.MutationObserver = class { observe(){} disconnect(){} takeRecords(){return [];} };
export { document, window, Ev };
export function walk(n, out=[]){ for (const c of n.childNodes){ out.push(c); walk(c,out);} return out; }
export function findAll(root, pred){ return walk(root).filter(n=>n.nodeType===1 && pred(n)); }
