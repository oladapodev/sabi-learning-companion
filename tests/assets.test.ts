/// <reference types="node" />
import { describe,it,expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import fs from 'node:fs';
import { validateDiagram } from '../shared/diagram.mjs';
import { BRAND_IDS,MOTION_ASSETS } from '../shared/assets.mjs';
import brands from '../shared/brands.json';
import { diagramObjects } from '../src/board/diagram';
import { BoardScene } from '../src/board/BoardScene';

describe('safe rich teaching assets',()=>{
 it('every allowed brand has a frozen local SVG',()=>{
  expect(brands.map(b=>b.id).sort()).toEqual([...BRAND_IDS].sort());
  for(const b of brands){const svg=fs.readFileSync(`public${b.src}`,'utf8');expect(svg).toContain('<svg');expect(svg).not.toMatch(/<script|<foreignObject|javascript:/i);}
 });
 it('GIFs and deterministic posters exist',()=>{
  for(const asset of Object.values(MOTION_ASSETS)){
   expect(fs.readFileSync(`public${asset.src}`).subarray(0,3).toString()).toBe('GIF');
   expect(fs.existsSync(`public${asset.poster}`)).toBe(true);
  }
 });
 it('rejects arbitrary URLs, keeps only known asset IDs and bounds code',()=>{
  const d=validateDiagram({nodes:[{id:'x',label:'Example',brand:'evil',visual:'javascript:alert(1)',motion:'https://evil.test/a.gif',code:'<script>alert(1)</script>\n'.repeat(20)}]})!;
  expect(d.nodes[0].brand).toBe(null);expect(d.nodes[0].visual).toBe(null);expect(d.nodes[0].motion).toBe(null);
  expect(d.nodes[0].code!.split('\n').length).toBeLessThanOrEqual(7);
  const html=renderToStaticMarkup(createElement(BoardScene,{objects:diagramObjects(d,[],0),mode:'static',t:5000}));
  expect(html).not.toContain('<script>');expect(html).toContain('&lt;script&gt;');
 });
 it('renders illustrations, actual code and motion posters without generic note backgrounds',()=>{
  const d=validateDiagram({title:'One example',nodes:[{id:'sun',label:'Sunlight',visual:'sun',column:0},{id:'code',label:'Edit a file',code:'- Hello\n+ Hello Sabi',column:1},{id:'motion',label:'Energy arrives',motion:'sunlight-energy',column:2}]})!;
  const html=renderToStaticMarkup(createElement(BoardScene,{objects:diagramObjects(d,[],0),mode:'static',t:5000}));
  expect(html).toContain('sun illustration');expect(html).toContain('+ Hello Sabi');expect(html).toContain('sunlight-energy.png');expect(html).not.toContain('sunlight-energy.gif');
 });
});
