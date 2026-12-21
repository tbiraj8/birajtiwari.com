import { Component } from '@angular/core';
@Component({
  selector:'portfolio-nav',
  template:`<header><nav class="wrap" aria-label="Main navigation">
    <a class="brand" href="/" aria-label="Biraj Tiwari home">BT</a>
    <div class="links"><a href="/">Portfolio</a><a href="/labs/agent-evaluation">AI lab</a><a href="/labs/architecture">Architecture</a><a href="/blog/index.html">Blog</a><a href="/resume">Résumé</a></div>
    <a class="contact-link" href="/#contact">Get in touch</a>
  </nav></header>`,
  styleUrls:['./public-nav.scss'],
  styles:[':host{display:block;position:sticky;top:0;z-index:5}.brand{font-size:28px;font-weight:700;letter-spacing:-.07em}']
})
export class Navigation {}
