// M7's movian/store Proxy setter returns undefined, so writes need non-strict mode.

var pages = require('movian/page');
var popup = require('native/popup');
var library = require('movian/store').create('library');
var catalog = require('./catalog');
var playback = require('./playback');
var prefix = 'smartrutube:';
var logo = Plugin.path + 'logo.svg';
var searchPath = '/api/search/combined/video_playlist?query=';

require('movian/service').create('SmartRuTube', prefix + 'start', 'video', true, logo);

function remember(video) {
    var history = (library.history || []).filter(function(item) { return item.id !== video.id; });
    history.unshift(video);
    library.history = history.slice(0, 100);
}

function listing(section, path, title) {
    return prefix + 'list:' + section + ':' + encodeURIComponent(path) + ':' + encodeURIComponent(title);
}

function append(page, section, data, favorites) {
    var url;
    if (data.id) url = prefix + 'play:' + data.id;
    else if (data.feed) url = prefix + 'feed:' + data.feed + ':' + encodeURIComponent(data.title || '');
    else url = listing(section, data.path, data.title);
    var item = page.appendItem(url, data.id ? 'video' : 'directory', {title: data.title, icon: data.icon || ''});
    var meta = item.root.metadata;
    meta.subtitle = data.subtitle || '';
    meta.badge = data.badge || '';
    if (!data.id) return;
    meta.videoId = data.id;
    if (data.channel) meta.channelUrl = listing(section, '/api/video/person/' + data.channel + '/', data.subtitle);
    meta.favorite = favorites[data.id] ? 1 : 0;
    page.onEvent('Favorite' + data.id, function() {
        var previous = library.favorites || {};
        var saved = {};
        Object.keys(previous).forEach(function(id) { saved[id] = previous[id]; });
        if (saved[data.id]) delete saved[data.id];
        else saved[data.id] = data;
        library.favorites = saved;
        meta.favorite = saved[data.id] ? 1 : 0;
        if (section === 'favorites' && !saved[data.id]) {
            item.destroy();
            if (!Object.keys(saved).length) page.metadata.notice = 'В избранном пока ничего нет';
        }
    });
}

function load(page, section, path, links) {
    var seen = {};
    var favorites = library.favorites || {};
    function more() {
        var batch = catalog.batch(path);
        var added = 0;
        batch.items.forEach(function(data) {
            var key = data.id || data.path || data.feed;
            if (seen[key]) return;
            seen[key] = true;
            append(page, section, data, favorites);
            added++;
        });
        if (links) {
            links.forEach(function(row) { append(page, section, row); });
            links = null;
        } else if (!added && !Object.keys(seen).length) page.metadata.notice = 'Ничего не найдено';
        if (!added || !batch.next || batch.next === path) return false;
        path = batch.next;
        return true;
    }
    if (more()) page.paginator = function() {
        try { return more(); }
        catch (err) { page.metadata.notice = err.message; return false; }
    };
}

function search(page) {
    var result = popup.textDialog('Поиск на RUTUBE или ссылка на видео', true, true);
    var query = !result.rejected && String(result.input || '').trim();
    if (!query) return;
    var match = /^https?:\/\/(?:www\.)?rutube\.ru\/(?:video|shorts|play\/embed)\/([a-f0-9]{32})(?:[/?#]|$)/i.exec(query);
    page.redirect(prefix + (match ? 'play:' + match[1] : 'search:' + encodeURIComponent(query)));
}

function route(pattern, section, title, render) {
    new pages.Route(prefix + pattern + '$', function(page, a, b, c) {
        page.type = 'raw';
        page.loading = true;
        page.metadata.glwview = Plugin.path + 'views/catalog.view';
        page.metadata.section = section || a;
        page.metadata.title = title;
        page.onEvent('Search', function() { search(page); });
        try { render(page, a, b, c); }
        catch (err) { page.metadata.notice = err.message || String(err); }
        page.loading = false;
    });
}

new pages.Route(prefix + 'account$', require('./account-page'));
route('subscriptions', 'account', 'Мои подписки', function(page) {
    if (!require('./account').name()) throw new Error('Войдите в аккаунт RUTUBE');
    load(page, 'account', '/api/subscription/video/');
});
route('start', 'start', 'Главная', function(page) {
    var rows = catalog.rows('tab_new_main', 'Главная');
    load(page, 'start', rows.shift().path, rows);
});
route('catalog', 'catalog', 'Каталог', function(page) {
    load(page, 'catalog', catalog.rows('tab_new_main', 'Каталог')[0].path);
});
route('live', 'live', 'ТВ онлайн', function(page) {
    var rows = catalog.rows('live_smarttv', 'Главная');
    load(page, 'live', rows.shift().path, rows);
});
route('feed:([a-zA-Z0-9_-]+):(.*)', 'catalog', 'Каталог', function(page, slug, title) {
    page.metadata.title = decodeURIComponent(title) || 'Каталог';
    catalog.rows(slug).forEach(function(row) { append(page, 'catalog', row); });
});
route('list:(start|live|catalog|search|favorites|history|account):([^:]+):(.*)', null, 'Видео', function(page, section, encoded, title) {
    var path = decodeURIComponent(encoded);
    if (!/^\/(?:pangolin\/api\/tv\/resource\/[\w-]+\/\d+|api\/(?:metainfo\/tv\/\d+\/video|video\/person\/\d+\/|v2\/playlist\/custom\/\d+\/videos\/))$/.test(path)) throw new Error('Неверная ссылка');
    page.metadata.title = decodeURIComponent(title);
    load(page, section, path);
});
route('history', 'history', 'История', function(page) {
    var history = library.history || [];
    var favorites = library.favorites || {};
    if (!history.length) page.metadata.notice = 'Здесь появятся просмотренные видео';
    history.forEach(function(video) { append(page, 'history', video, favorites); });
});
route('favorites', 'favorites', 'Избранное', function(page) {
    var saved = library.favorites || {};
    var ids = Object.keys(saved);
    if (!ids.length) page.metadata.notice = 'В избранном пока ничего нет';
    ids.reverse().forEach(function(id) { append(page, 'favorites', saved[id], saved); });
});
route('search:(.+)', 'search', 'Поиск', function(page, query) {
    page.metadata.title = 'Поиск: ' + decodeURIComponent(query);
    load(page, 'search', searchPath + encodeURIComponent(decodeURIComponent(query)));
});
new pages.Searcher('SmartRuTube', logo, function(page, query) {
    try { load(page, 'search', searchPath + encodeURIComponent(query)); }
    catch (err) { page.appendPassiveItem('label', null, {title: err.message}); }
    page.loading = false;
});
new pages.Route(prefix + 'play:([a-fA-F0-9]{32})$', function(page, id) {
    playback.play(page, id, remember);
});
