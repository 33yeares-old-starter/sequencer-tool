// Caches the first read of Response body and reuses it for .text()/.json()
(function(){
  if (typeof Response === "undefined") return;
  const _text = Response.prototype.text;
  const _json = Response.prototype.json;
  Response.prototype.text = function(){
    if (!this._cachedText) {
      this._cachedText = _text.call(this).catch(err => { this._cachedText = null; throw err; });
    }
    return this._cachedText.then(s => String(s));
  };
  Response.prototype.json = function(){
    if (this._cachedText) {
      return this._cachedText.then(s => { return JSON.parse(String(s || "{}")); });
    }
    this._cachedText = _text.call(this).catch(err => { this._cachedText = null; throw err; });
    return this._cachedText.then(s => { return JSON.parse(String(s || "{}")); });
  };
})();