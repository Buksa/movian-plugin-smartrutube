'use strict';

var account = require('./account');
var origin = 'https://rutube.ru';
var tv = '/pangolin/api/tv/';


exports.rows = function(slug, tab) {
    var feed = account.get(tv + 'feeds/' + slug + '/');
    var rows = [];
    feed.tabs.forEach(function(group, index) {
        if (tab && group.name !== tab) return;
        group.resources.forEach(function(row) {
            var params = row.extra_params || {};
            if (String(params.authorized) === 'true' && !account.name()) return;
            if (row.content_type.model === 'brandselection') return;
            rows.push({title: row.name, subtitle: index && !tab ? group.name : '',
                path: tv + 'resource/' + slug + '/' + row.id});
        });
    });
    if (!rows.length) throw new Error('Нет доступных подборок');
    return rows;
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
    if (/^\d+$/.test(data.id)) {
        var path;
        if (model === 'tv') path = '/api/metainfo/tv/' + data.id + '/video';
        if (model === 'userchannel') path = '/api/video/person/' + data.id + '/';
        if (model === 'playlist') path = '/api/v2/playlist/custom/' + data.id + '/videos/';
        if (path) return {path: path, title: title, icon: data.picture || data.poster_url || data.icon || data.thumbnail_url};
    }
    if (!/^[a-f0-9]{32}$/i.test(data.id) || data.is_deleted) return null;
    var author = data.author || {};
    return {id: data.id, title: title, icon: data.thumbnail_url || data.picture_url,
        subtitle: author.name || '', channel: author.id,
        badge: data.is_on_air ? 'ЭФИР' : data.duration > 0 ? clock(data.duration) : ''};
}

exports.batch = function(path) {
    var result = account.get(path);
    var next = result.next || '';
    if (next.indexOf(origin) === 0) next = next.slice(origin.length);
    // Keep opaque next_context intact, but never follow a different endpoint.
    if (!result.has_next || next.split('?')[0] !== path.split('?')[0]) next = '';
    return {items: result.results.map(card).filter(Boolean), next: next};
};
