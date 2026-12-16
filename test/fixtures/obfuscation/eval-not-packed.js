// Ordinary dynamic code, written for these tests: eval and new Function, but not packed.
// The check already reports these as dynamic code; it must not also call them obfuscated.
var result = eval(function (a, b) {
  return a + b;
}.toString());
var add = new Function('a', 'b', 'return a + b');
var run = eval('(function(p,a,c,k){return p+a+c+k})');
function decode(p, a, c, k, e, r) {
  return [p, a, c, k, e, r].join(',');
}
var packedLooking = 'eval(function(p,a,c,k,e,r){'; // a string that holds the start, as an unpacker would
console.log(result, add(1, 2), run(1, 2, 3, 4), decode(1, 2, 3, 4, 5, 6), packedLooking);
