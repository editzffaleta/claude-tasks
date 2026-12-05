// Markdown do painel (public/js/util.js) rodando no Node: o texto vira HTML seguro.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { linkify, md } from '../public/js/util.js';

const A = (url, text = url) => `<a href="${url}" target="_blank" rel="noopener">${text}</a>`;
const B = (id) => `<button class="task-link" data-task="${id}">#${id}</button>`;

test('formatação de sempre continua igual', () => {
  assert.equal(md('**negrito** *itálico* ~~riscado~~ `código`'), '<p><b>negrito</b> <i>itálico</i> <s>riscado</s> <code>código</code></p>');
  assert.equal(md('[doc](https://a.b/c)'), `<p>${A('https://a.b/c', 'doc')}</p>`);
  assert.equal(md('veja https://a.b/c.'), `<p>veja ${A('https://a.b/c')}.</p>`);
  assert.equal(md('[x](javascript:void)'), `<p>${A('#', 'x')}</p>`);
  assert.equal(md('![logo](https://a.b/l.png)'), '<p><img src="https://a.b/l.png" alt="logo" loading="lazy"></p>');
  assert.equal(md('oi @Ana', { mentions: ['Ana Lima'] }), '<p>oi <span class="mention">@Ana</span></p>');
  assert.equal(md('**veja [doc](https://a.b/c)**'), `<p><b>veja ${A('https://a.b/c', 'doc')}</b></p>`);
  assert.equal(md('https://a.b/x[doc](https://c.d)'), `<p>${A('https://a.b/x')}${A('https://c.d', 'doc')}</p>`);
  assert.equal(md('- [x] feito em https://a.b/c'), `<ul><li><span class="md-check on">☑</span> feito em ${A('https://a.b/c')}</li></ul>`);
  assert.equal(md('[![CI](https://a.b/s.svg)](https://a.b/ci)'), `<p>${A('https://a.b/ci', '<img src="https://a.b/s.svg" alt="CI" loading="lazy">')}</p>`);
});

test('endereço no texto alternativo de uma imagem não vira link dentro do atributo', () => {
  assert.equal(
    md('![foto https://exemplo.com/x](https://exemplo.com/img.png)'),
    '<p><img src="https://exemplo.com/img.png" alt="foto https://exemplo.com/x" loading="lazy"></p>',
  );
});

test('código no texto alternativo vira texto simples', () => {
  assert.equal(md('![`a"b`](https://a.b/f.png)'), '<p><img src="https://a.b/f.png" alt="a&quot;b" loading="lazy"></p>');
});

test('endereço no texto de um link não cria um link dentro do outro', () => {
  assert.equal(md('[veja https://x.y/z](https://a.b)'), `<p>${A('https://a.b', 'veja https://x.y/z')}</p>`);
});

test('os marcadores internos não podem vir do texto', () => {
  assert.equal(md('x\u00010\u0001 y\u00000\u0000'), '<p>x0 y0</p>');
});

test('nenhum atributo gerado contém marcação', () => {
  const hostis = [
    '![foto https://exemplo.com/x](https://exemplo.com/img.png)',
    '![a **b** ~~c~~ *d* @Ana https://e.f/g](https://a.b/i.png)',
    '![`x` https://e.f/g`y`](https://a.b/i.png)',
    '[link https://e.f/g **b**](https://a.b)',
    '(https://e.f/g) ![x (https://h.i/j)](https://a.b/i.png)',
    '> citação ![q https://e.f/g](https://a.b/i.png)',
    '- item ![q https://e.f/g](https://a.b/i.png)',
    '[x](https://e.f/`g`)',
    '![x](https://e.f/`g`)',
    '[x](https://e.f/![i](https://a.b/i.png))',
    '[![q https://e.f/g](https://a.b/i.png)](https://a.b)',
  ];
  for (const src of hostis) {
    const html = md(src, { mentions: ['Ana Lima'] });
    assert.doesNotMatch(html, /[\u0000\u0001]/, `marcador interno na saída de: ${src}`);
    assert.doesNotMatch(html, /="[^"]*</, `atributo com marcação em: ${src}\n${html}`);
    assert.equal((html.match(/<a /g) || []).length, (html.match(/<\/a>/g) || []).length, html);
    assert.doesNotMatch(html, /<a [^>]*>(?:(?!<\/a>).)*<a /s, `link dentro de link em: ${src}\n${html}`);
  }
});

test('#número do chat vira botão só no texto, nunca dentro de atributo', () => {
  assert.equal(linkify(md('veja #12 e (#13)')), `<p>veja ${B(12)} e (${B(13)})</p>`);
  assert.equal(linkify(md('#14 no começo')), `<p>${B(14)} no começo</p>`);
  assert.equal(linkify(md('- #19 item')), `<ul><li>${B(19)} item</li></ul>`);
  assert.equal(linkify(md('![foto #12](https://a.b/i.png)')), '<p><img src="https://a.b/i.png" alt="foto #12" loading="lazy"></p>');
});
