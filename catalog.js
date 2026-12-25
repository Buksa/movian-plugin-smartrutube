'use strict';

var account = require('./account');
var origin = 'https://rutube.ru';
var tv = '/pangolin/api/tv/';
var destinations = require('./destinations');
var cache;
function reset() {
    cache = {feeds: {}, batches: {}, pending: {}};
}
reset();
account.onSessionChange(reset);

function cached(cache, path) {
    var entry = cache && cache[path];
    if (entry && entry.until > Date.now()) return entry.value;
}

function put(kind, path, value) {
    var entries = cache[kind];
    var keys = Object.keys(entries);
    if (keys.length >= (kind === 'feeds' ? 6 : 24)) delete entries[keys[0]];
    entries[path] = {value: value, until: Date.now() + (kind === 'feeds' ? 600000 : 60000)};
}

// Detach just this listing, including its prefetched continuation. Other
// viewers of an old request still get their result, but it cannot refill the cache.
function invalidate(kind, path) {
    var entries = cache[kind];
    while (path) {
        var entry = entries[path];
        delete entries[path];
        delete cache.pending[path];
        path = kind === 'batches' && entry && entry.value.next;
    }
}

// The same session can open a second page while the first request is in flight.
function fetch(kind, path, done) {
    var hit = cached(cache[kind], path);
    if (hit) return done && done(null, hit);
    var pending = cache.pending;
    if (pending[path]) {
        if (done) pending[path].push(done);
        return;
    }
    var listeners = pending[path] = done ? [done] : [];
    account.get(path, function(err, data) {
        var current = pending[path] === listeners && pending === cache.pending;
        if (current) delete pending[path];
        if (pending !== cache.pending) err = err || new Error('Аккаунт изменился');
        // A timed-out prefetch has already used the full waiting budget.
        else if (current && err && !err.timedOut && !done && listeners.length) {
            listeners.forEach(function(cb) { fetch(kind, path, cb); });
            return;
        }
        var value;
        if (!err) {
            try {
                if (kind === 'feeds') {
                    if (!Array.isArray(data.tabs)) throw new Error('Некорректная подборка RUTUBE');
                    value = data;
                } else value = batch(path, data);
                if (current) put(kind, path, value);
            } catch (e) { err = e; }
        }
        listeners.forEach(function(cb) { cb(err, value); });
    }, !done);
}

function rows(feed, slug, tab) {
    var rows = [];
    feed.tabs.forEach(function(group, index) {
        if (tab && group.name !== tab) return;
        group.resources.forEach(function(row) {
            var params = row.extra_params || {};
            if (String(params.authorized) === 'true' && !account.name()) return;
            if (row.content_type.model === 'brandselection') return;
            rows.push({title: row.name, subtitle: index && !tab ? group.name : '',
                path: destinations.resource(slug, row.id)});
        });
    });
    if (!rows.length) throw new Error('Нет доступных подборок');
    return rows;
}

exports.rows = function(slug, tab, done, refresh) {
    var path = tv + 'feeds/' + slug + '/';
    if (refresh) invalidate('feeds', path);
    fetch('feeds', path, function(err, feed) {
        if (err) return done(err);
        var list;
        try { list = rows(feed, slug, tab); }
        catch (e) { return done(e); }
        done(null, list);
    });
};

function clock(seconds) {
    function two(n) { return (n < 10 ? '0' : '') + n; }
    seconds = Math.floor(seconds);
    return (seconds >= 3600 ? Math.floor(seconds / 3600) + ':' : '') +
        two(Math.floor(seconds / 60) % 60) + ':' + two(seconds % 60);
}

function card(entry) {
    var target = /^\/feeds\/([\w-]+)\/?$/.exec(entry.target);
    if (target) return {title: entry.title, feed: target[1], icon: entry.picture_dark || entry.picture};
    var data = entry.object || entry;
    var model = entry.content_type && entry.content_type.model || entry.content_type;
    var title = data.title || data.name;
    if (!title) return null;
    var path = destinations.path(model, data.id);
    if (path) return {path: path, title: title, icon: data.picture || data.poster_url || data.icon || data.thumbnail_url};
    if (!/^[a-f0-9]{32}$/i.test(data.id) || data.is_deleted) return null;
    var author = data.author || {};
    return {id: data.id, title: title, icon: data.thumbnail_url || data.picture_url,
        subtitle: author.name || '', channel: author.id,
        badge: data.is_on_air ? 'ЭФИР' : data.duration > 0 ? clock(data.duration) : ''};
}

function batch(path, result) {
    var next = result.next || '';
    if (next.indexOf(origin) === 0) next = next.slice(origin.length);
    // Keep opaque next_context intact, but never follow a different endpoint.
    if (!result.has_next || next.split('?')[0] !== path.split('?')[0]) next = '';
    return {items: result.results.map(card).filter(Boolean), next: next};
}

// Each listing owns its cursor and deduplication; only normalized batches are shared.
exports.listing = function(path, active, refresh) {
    if (refresh) invalidate('batches', path);
    var generation = account.generation();
    var visited = {};
    var seen = Object.create(null);
    var busy = false;

    return function more(done) {
        if (busy || !path || !active()) return;
        busy = true;
        var skipped = 0;
        function finish(err, items) {
            busy = false;
            if (err) path = '';
            done(err, items, !!path);
            if (path && active() && generation === account.generation()) fetch('batches', path);
        }
        function advance() {
            if (generation !== account.generation()) return finish(new Error('Аккаунт изменился. Откройте раздел заново.'));
            visited[path] = true;
            fetch('batches', path, function(err, page) {
                if (!active()) return;
                if (err) return finish(err);
                var items = page.items;
                var unique;
                for (var i = 0; i < items.length; i++) {
                    var item = items[i];
                    var key = item.id || item.path || item.feed;
                    if (seen[key]) {
                        if (!unique) unique = items.slice(0, i);
                    } else {
                        seen[key] = true;
                        if (unique) unique.push(item);
                    }
                }
                if (unique) items = unique;
                path = visited[page.next] ? '' : page.next;
                // A changing cursor can repeat the same cards indefinitely.
                if (!items.length && path) {
                    if (++skipped >= 8) return finish(new Error('RUTUBE не вернул новых карточек'));
                    return advance();
                }
                finish(null, items);
            });
        }
        advance();
    };
};
