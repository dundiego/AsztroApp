import json,sys,swisseph as swe
cases=json.load(open(sys.argv[1]))
ids={'nap':swe.SUN,'hold':swe.MOON,'merkur':swe.MERCURY,'venusz':swe.VENUS,'mars':swe.MARS,'jupiter':swe.JUPITER,'szaturnusz':swe.SATURN,'uranusz':swe.URANUS,'neptunusz':swe.NEPTUNE,'pluto':swe.PLUTO,'eszaki_holdcsomopont':swe.MEAN_NODE,'lilith':swe.MEAN_APOG}
def diff(a,b): return abs((a-b+540)%360-180)
mx={}; signmis={}
for c in cases:
    jd=c['t']/86400000+2440587.5
    for k,i in ids.items():
        ref=swe.calc_ut(jd,i,swe.FLG_MOSEPH)[0][0]
        d=diff(ref,c['p'][k]); mx[k]=max(mx.get(k,0),d)
        if int(ref//30)!=int(c['p'][k]//30): signmis[k]=signmis.get(k,0)+1
    cusps,ascmc=swe.houses(jd,c['lat'],c['lng'],b'P')
    for k,ref in (('asc',ascmc[0]),('mc',ascmc[1])):
        d=diff(ref,c['p'][k]); mx[k]=max(mx.get(k,0),d)
        if int(ref//30)!=int(c['p'][k]//30): signmis[k]=signmis.get(k,0)+1
    if c['sys']=='Placidus' and abs(c['lat'])<66:
        for n in range(12):
            d=diff(cusps[n],c['h'][n]); mx['haz']=max(mx.get('haz',0),d)
for k,v in mx.items(): print(f'{k:22s} max hiba {v*60:7.2f} ívperc  jegyeltérés: {signmis.get(k,0)}')
