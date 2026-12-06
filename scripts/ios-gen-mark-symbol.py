#!/usr/bin/env python3
"""Writes the New task control's custom SF Symbol (apps/ios/Widgets/Assets.xcassets/todopia.add.symbolset) from the
grid of TodopiaMark.swift (TPWidgetsUI/Shared), its add form. Keep the numbers below equal to the Swift ones.

Usage: scripts/ios-gen-mark-symbol.py apps/ios/Widgets/Assets.xcassets/todopia.add.symbolset [preview.svg]
"""
import math,sys,os
top,left,right,bottom,radius=16,10,90,92,16
ringXs=[28,50,72];ringTop=2;ringW=8;ringH=11
eyeXs=[36,60];eyeTop=40;eyeW=11;eyeH=24
nx,ny,nr=80,82,26
arm,th=16,7
k=0.8
def P(x,y): return f"{(x-left)*k:.2f} {(y-bottom)*k:.2f}"
def rr(x,y,w,h,r):
    # rounded rect path, r = corner radius, clockwise
    return (f"M{P(x+r,y)} L{P(x+w-r,y)} A{r*k:.2f} {r*k:.2f} 0 0 1 {P(x+w,y+r)} L{P(x+w,y+h-r)} "
            f"A{r*k:.2f} {r*k:.2f} 0 0 1 {P(x+w-r,y+h)} L{P(x+r,y+h)} A{r*k:.2f} {r*k:.2f} 0 0 1 {P(x,y+h-r)} "
            f"L{P(x,y+r)} A{r*k:.2f} {r*k:.2f} 0 0 1 {P(x+r,y)} Z")
ry=ny-math.sqrt(nr*nr-(right-nx)**2); bx=nx-math.sqrt(nr*nr-(bottom-ny)**2)
d=[f"M{P(left+radius,top)} L{P(right-radius,top)} Q{P(right,top)} {P(right,top+radius)} L{P(right,ry)} "
   f"A{nr*k:.2f} {nr*k:.2f} 0 0 0 {P(bx,bottom)} L{P(left+radius,bottom)} Q{P(left,bottom)} {P(left,bottom-radius)} "
   f"L{P(left,top+radius)} Q{P(left,top)} {P(left+radius,top)} Z"]
for x in ringXs: d.append(rr(x-ringW/2,ringTop,ringW,ringH,ringW/2))
for x in eyeXs: d.append(rr(x-eyeW/2,eyeTop,eyeW,eyeH,eyeW/2))
h=th/2;a=arm;cx,cy=nx,ny
pts=[(cx-h,cy-a),(cx+h,cy-a),(cx+h,cy-h),(cx+a,cy-h),(cx+a,cy+h),(cx+h,cy+h),(cx+h,cy+a),(cx-h,cy+a),(cx-h,cy+h),(cx-a,cy+h),(cx-a,cy-h),(cx-h,cy-h)]
d.append("M"+" L".join(P(*q) for q in pts)+" Z")
path=" ".join(d)
w=(max(right,nx+arm)-left)*k
x0=1391.0
svg=f'''<?xml version="1.0" encoding="UTF-8"?>
<!--Generated from TodopiaMark.swift's grid (the add form): the calendar pad with eyes and a plus in a notch.-->
<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">
<svg version="1.1" xmlns="http://www.w3.org/2000/svg" width="3300" height="2200">
 <g id="Notes">
  <text style="stroke:none;fill:black;font-family:sans-serif;font-size:13;" transform="matrix(1 0 0 1 263 1953)">Template v.3.0</text>
 </g>
 <g id="Guides">
  <line id="Baseline-S" style="fill:none;stroke:#27AAE1;opacity:1;stroke-width:0.5;" x1="263" x2="3036" y1="696" y2="696"/>
  <line id="Capline-S" style="fill:none;stroke:#27AAE1;opacity:1;stroke-width:0.5;" x1="263" x2="3036" y1="625.541" y2="625.541"/>
  <line id="Baseline-M" style="fill:none;stroke:#27AAE1;opacity:1;stroke-width:0.5;" x1="263" x2="3036" y1="1126" y2="1126"/>
  <line id="Capline-M" style="fill:none;stroke:#27AAE1;opacity:1;stroke-width:0.5;" x1="263" x2="3036" y1="1055.54" y2="1055.54"/>
  <line id="Baseline-L" style="fill:none;stroke:#27AAE1;opacity:1;stroke-width:0.5;" x1="263" x2="3036" y1="1556" y2="1556"/>
  <line id="Capline-L" style="fill:none;stroke:#27AAE1;opacity:1;stroke-width:0.5;" x1="263" x2="3036" y1="1485.54" y2="1485.54"/>
  <line id="left-margin-Regular-M" style="fill:none;stroke:#00AEEF;stroke-width:0.5;opacity:1.0;" x1="{x0:.1f}" x2="{x0:.1f}" y1="1030.79" y2="1150.12"/>
  <line id="right-margin-Regular-M" style="fill:none;stroke:#00AEEF;stroke-width:0.5;opacity:1.0;" x1="{x0+w:.1f}" x2="{x0+w:.1f}" y1="1030.79" y2="1150.12"/>
 </g>
 <g id="Symbols">
  <g id="Regular-M" transform="matrix(1 0 0 1 {x0:.1f} 1126)">
   <path style="fill-rule:evenodd" d="{path}"/>
  </g>
 </g>
</svg>
'''
out=sys.argv[1]; os.makedirs(out,exist_ok=True)
open(os.path.join(out,"todopia.add.svg"),"w").write(svg)
open(os.path.join(out,"Contents.json"),"w").write('{\n  "info" : {\n    "author" : "xcode",\n    "version" : 1\n  },\n  "symbols" : [\n    {\n      "filename" : "todopia.add.svg",\n      "idiom" : "universal"\n    }\n  ]\n}\n')
prev=f'<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400" viewBox="-10 -80 100 100"><path fill-rule="evenodd" d="{path}"/></svg>'
if len(sys.argv) > 2:
    open(sys.argv[2],"w").write(prev)
