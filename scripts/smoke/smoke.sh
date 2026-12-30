#!/usr/bin/env bash
# Smoke test on an emulator: the title (the station running), the station with a few
# upgrades bought, each panel tab, back to the title.
PKG=com.anuragstpl.stationtycoon
source "$(dirname "$0")/${SMOKE_HEAD:-head.sh}"
shot 01-title
connect
js "JSON.stringify({banner: getComputedStyle(document.documentElement).getPropertyValue('--banner'), top: getComputedStyle(document.documentElement).getPropertyValue('--top'), text: __g.text().slice(0,60), gl: !!document.createElement('canvas').getContext('webgl2')})"
js "(async()=>{__g.go.station(); await new Promise(r=>setTimeout(r,30000)); return __g.play(6, 400)})()"
shot 02-station
js "(async()=>{[...document.querySelectorAll('.tab')][1].click(); await new Promise(r=>setTimeout(r,1000)); return __g.text().slice(0,200)})()"
shot 03-stalls
js "(async()=>{[...document.querySelectorAll('.tab')][2].click(); await new Promise(r=>setTimeout(r,1000)); return __g.text().slice(0,200)})()"
shot 04-move
js "(async()=>{__g.go.title(); await new Promise(r=>setTimeout(r,3000)); return JSON.stringify(await __g.core('state',{now: Date.now()})).slice(0,200)})()"
shot 05-title
finish
