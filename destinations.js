'use strict';

// Keep the list: URLs already saved by Movian. Only these templates can
// produce a path that is allowed to receive the viewer's credentials.
var paths = {
    tv: '/api/metainfo/tv/:id/video',
    userchannel: '/api/video/person/:id/',
    playlist: '/api/v2/playlist/custom/:id/videos/'
};
var resource = '/pangolin/api/tv/resource/:slug/:id';
var allowed = Object.keys(paths).map(function(key) { return paths[key]; });
allowed.push(resource);
var pattern = new RegExp('^(?:' + allowed.join('|').replace(/:id/g, '[0-9]+').replace(':slug', '[A-Za-z0-9_-]+') + ')$');

function path(model, id) {
    if (Object.prototype.hasOwnProperty.call(paths, model) && /^\d+$/.test(id)) {
        return paths[model].replace(':id', id);
    }
}
exports.path = path;
exports.resource = function(slug, id) {
    return resource.replace(':slug', slug).replace(':id', id);
};

exports.decode = function(encoded) {
    var value = decodeURIComponent(encoded);
    if (!pattern.test(value)) throw new Error('Неверная ссылка');
    return value;
};

function listing(section, target, title) {
    return 'smartrutube:list:' + section + ':' + encodeURIComponent(target) + ':' + encodeURIComponent(title || '');
}

exports.url = function(section, card) {
    if (card.id) return 'smartrutube:play:' + card.id;
    if (card.feed) return 'smartrutube:feed:' + card.feed + ':' + encodeURIComponent(card.title || '');
    return listing(section, card.path, card.title);
};

exports.channel = function(section, id, title) {
    var target = path('userchannel', id);
    return target && listing(section, target, title);
};
