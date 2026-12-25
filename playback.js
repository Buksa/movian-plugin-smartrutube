'use strict';

var account = require('./account');
var prop = require('movian/prop');

exports.play = function(page, id, remember) {
    page.loading = true;
    account.get('/api/play/options/' + id + '/?no_404=true', function(err, options) {
        if (prop.isZombie(page.root)) return;
        page.loading = false;
        if (err) return page.error(err.message || String(err));
        var hls = options.live_streams && options.live_streams.hls;
        var stream = options.video_balancer && options.video_balancer.m3u8;
        var live = !stream && !!(hls && hls.length);
        if (live) stream = hls[0].url;
        if (options.has_video === false || !/^https?:\/\//.test(stream)) {
            page.error('Видео недоступно или требует подписки');
            return;
        }
        var title = options.title || 'RUTUBE';
        var icon = options.thumbnail_url || options.picture_url || '';
        remember({id: id, title: title, icon: icon, subtitle: live ? 'Прямой эфир' : 'Видео', badge: live ? 'ЭФИР' : ''});
        page.type = 'video';
        page.source = 'videoparams:' + JSON.stringify({
            title: title, icon: icon, sources: [{url: 'hls:' + stream}],
            canonicalUrl: 'smartrutube:play:' + id,
            no_fs_scan: true, no_subtitle_scan: true
        });
    });
};
