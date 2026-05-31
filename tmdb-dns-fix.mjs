// Temporary preload: the local ISP DNS-hijacks api.themoviedb.org to a dead
// sinkhole IP, so Node's fetch times out. We reroute *only* that host through
// a public resolver (8.8.8.8) which returns the real CloudFront IPs. Everything
// else keeps the system resolver. Load via:  NODE_OPTIONS="--import ./tmdb-dns-fix.mjs"
import dnsDefault, { Resolver } from "node:dns";

const TARGET = "api.themoviedb.org";
const resolver = new Resolver();
resolver.setServers(["8.8.8.8", "1.1.1.1"]);

const orig = dnsDefault.lookup;
function patched(hostname, options, callback) {
  if (typeof options === "function") {
    callback = options;
    options = {};
  }
  if (hostname !== TARGET) return orig.call(dnsDefault, hostname, options, callback);
  resolver.resolve4(hostname, (err, addrs) => {
    if (err || !addrs || !addrs.length) return orig.call(dnsDefault, hostname, options, callback);
    if (options && options.all) return callback(null, addrs.map((a) => ({ address: a, family: 4 })));
    callback(null, addrs[0], 4);
  });
}
dnsDefault.lookup = patched;
