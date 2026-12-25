// M7's movian/store Proxy setter returns undefined, so writes need non-strict mode.

var pages = require('movian/page');
var popup = require('native/popup');
var library = require('movian/store').create('library');
var catalog = require('./catalog');
var account = require('./account');
var destinations = require('./destinations');
var prop = require('movian/prop');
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

function append(page, section, data, favorites) {
    var url = destinations.url(section, data);
    var item = page.appendItem(url, data.id ? 'video' : 'directory', {title: data.title, icon: data.icon || ''});
    var meta = item.root.metadata;
    meta.subtitle = data.subtitle || '';
    meta.badge = data.badge || '';
    if (!data.id) return;
    meta.videoId = data.id;
    if (data.channel) meta.channelUrl = destinations.channel(section, data.channel, data.subtitle);
    meta.favorite = favorites[data.id] ? 1 : 0;
    // M7 keeps event handlers across page.flush(). Bind each ID once and
    // resolve it against the current grid instead of retaining destroyed items.
    var id = data.id;
    if (!(id in page.favoriteActions)) bindFavorite(page, id);
    page.favoriteActions[id] = function() {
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
    };
}

function bindFavorite(page, id) {
    page.onEvent('Favorite' + id, function() {
        var action = page.favoriteActions[id];
        if (action) action();
    });
}

function fail(page, err) {
    if (prop.isZombie(page.root)) return;
    page.metadata.notice = err.message || String(err);
    page.loading = false;
    page.asyncPaginator = null;
    page.haveMore(false);
}

function load(page, section, path, links) {
    var first = true;
    var token = page.loadToken;
    var next = catalog.listing(path, function() {
        return token === page.loadToken && !prop.isZombie(page.root);
    }, token > 1);
    function more() {
        next(function(err, items, hasMore) {
            if (err) return fail(page, err);
            try {
                var favorites = library.favorites || {};
                items.forEach(function(item) { append(page, section, item, favorites); });
                if (first && links) links.forEach(function(row) { append(page, section, row); });
                if (first && !items.length && !(links && links.length)) page.metadata.notice = 'Ничего не найдено';
                first = false;
                page.loading = false;
                page.asyncPaginator = hasMore ? more : null;
                page.haveMore(hasMore);
            } catch (e) { fail(page, e); }
        });
    }
    more();
}

function feed(page, section, slug, tab) {
    var token = page.loadToken;
    catalog.rows(slug, tab, function(err, rows) {
        if (token !== page.loadToken || prop.isZombie(page.root)) return;
        if (err) return fail(page, err);
        if (tab) {
            var first = rows.shift();
            load(page, section, first.path, section === 'catalog' ? null : rows);
        } else {
            rows.forEach(function(row) { append(page, section, row); });
            page.loading = false;
        }
    }, token > 1);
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
        page.loadToken = 1;
        page.favoriteActions = {};
        page.loading = true;
        // A cached first batch can publish haveMore before M7 attaches the grid.
        // Re-arm the existing cursor after the cloner has subscribed.
        page.onEvent('GridReady', function() {
            if (page.asyncPaginator && !prop.isZombie(page.root)) page.haveMore(true);
        });
        page.metadata.glwview = Plugin.path + 'views/catalog.view';
        page.metadata.section = section || a;
        page.metadata.title = title;
        page.onEvent('Search', function() { search(page); });
        function renderCurrent() {
            try { render(page, a, b, c); }
            catch (err) { fail(page, err); }
        }
        page.onEvent('RefreshGrid', function() {
            if (prop.isZombie(page.root)) return;
            page.loadToken++;
            page.asyncPaginator = null;
            page.haveMore(false);
            page.loading = true;
            page.metadata.notice = '';
            Object.keys(page.favoriteActions).forEach(function(id) { page.favoriteActions[id] = null; });
            page.flush();
            renderCurrent();
        });
        renderCurrent();
    });
}

new pages.Route(prefix + 'account$', require('./account-page'));
route('subscriptions', 'account', 'Мои подписки', function(page) {
    if (!account.name()) throw new Error('Войдите в аккаунт RUTUBE');
    load(page, 'account', '/api/subscription/video/');
});
route('start', 'start', 'Главная', function(page) {
    feed(page, 'start', 'tab_new_main', 'Главная');
});
route('catalog', 'catalog', 'Каталог', function(page) {
    feed(page, 'catalog', 'tab_new_main', 'Каталог');
});
route('live', 'live', 'ТВ онлайн', function(page) {
    feed(page, 'live', 'live_smarttv', 'Главная');
});
route('feed:([a-zA-Z0-9_-]+):(.*)', 'catalog', 'Каталог', function(page, slug, title) {
    page.metadata.title = decodeURIComponent(title) || 'Каталог';
    feed(page, 'catalog', slug);
});
route('list:(start|live|catalog|search|favorites|history|account):([^:]+):(.*)', null, 'Видео', function(page, section, encoded, title) {
    var path = destinations.decode(encoded);
    page.metadata.title = decodeURIComponent(title);
    load(page, section, path);
});
route('history', 'history', 'История', function(page) {
    var history = library.history || [];
    var favorites = library.favorites || {};
    if (!history.length) page.metadata.notice = 'Здесь появятся просмотренные видео';
    history.forEach(function(video) { append(page, 'history', video, favorites); });
    page.loading = false;
});
route('favorites', 'favorites', 'Избранное', function(page) {
    var saved = library.favorites || {};
    var ids = Object.keys(saved);
    if (!ids.length) page.metadata.notice = 'В избранном пока ничего нет';
    ids.reverse().forEach(function(id) { append(page, 'favorites', saved[id], saved); });
    page.loading = false;
});
route('search:(.+)', 'search', 'Поиск', function(page, query) {
    page.metadata.title = 'Поиск: ' + decodeURIComponent(query);
    load(page, 'search', searchPath + encodeURIComponent(decodeURIComponent(query)));
});
new pages.Searcher('SmartRuTube', logo, function(page, query) {
    page.favoriteActions = {};
    page.loading = true;
    load(page, 'search', searchPath + encodeURIComponent(query));
});
new pages.Route(prefix + 'play:([a-fA-F0-9]{32})$', function(page, id) {
    playback.play(page, id, remember);
});
