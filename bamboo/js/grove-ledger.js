/* The spruce ledger is a projection of individually synced timer operations and receipts.
   No frame, wake-up or replay writes a payment. One unit of account is one millisecond
   of work: funds always add up even when several short sessions pay for a single plant. */
(function(root){
  'use strict';
  const MINUTE = 60000;
  const rules = Object.freeze({
    version:1, forestId:'spruce-1', msPerCoin:5*MINUTE, matureGrowth:600, sproutProgress:.06,
    factors:Object.freeze([1,.6,.8,1,1.1,1.2])
  });
  const stamp = value => Number.isSafeInteger(value) && value >= 0;
  const identifier = value => typeof value === 'string' && value.length > 0;
  const compareId = (a,b) => a < b ? -1 : a > b ? 1 : 0;
  const coins = units => units/rules.msPerCoin;
  const amount = value => Math.round(value*rules.msPerCoin);
  const byTime = (a,b) => a.at-b.at || compareId(a.id,b.id);
  const dateKey = at => new Date(at).toISOString().slice(0,10);

  // Union and clip intervals before subtraction: a distraction overlapping a pause,
  // another distraction or the deadline may only remove real working time once.
  function intervals(ranges, start, end) {
    const sorted=[];
    for(const range of Array.isArray(ranges)?ranges:[]){
      if(!Array.isArray(range) || !stamp(range[0]))continue;
      const a=Math.max(start,range[0]), b=Math.min(end,range[1]==null?end:range[1]);
      if(stamp(b) && b>a)sorted.push([a,b]);
    }
    sorted.sort((a,b)=>a[0]-b[0] || a[1]-b[1]);
    const union=[];
    for(const pair of sorted){
      const last=union[union.length-1];
      if(last && pair[0]<=last[1])last[1]=Math.max(last[1],pair[1]);
      else union.push(pair);
    }
    return union;
  }
  function subtract(source, excluded) {
    const result=[];
    let first=0;
    for(const [a,b] of source){
      let left=a;
      while(first<excluded.length && excluded[first][1]<=a)first++;
      for(let i=first;i<excluded.length && excluded[i][0]<b;i++){
        const [x,y]=excluded[i];
        if(x>left)result.push([left,x]);
        left=Math.max(left,y);
        if(left>=b)break;
      }
      if(left<b)result.push([left,b]);
    }
    return result;
  }
  const total = ranges => ranges.reduce((sum,[a,b])=>sum+b-a,0);
  function endpointAtBudget(active,budget){
    if(!Number.isSafeInteger(budget) || budget<=0)return null;
    let left=budget;
    for(const [start,end] of active){
      if(left<=end-start)return start+left;
      left-=end-start;
    }
    return null;
  }
  function forecastSprout(tree,needed,ends,now){
    if(!tree.pending)return tree.sproutedAt;
    let at=now;
    ends.sort((a,b)=>a-b);
    for(let i=0;i<ends.length;i++){
      const rate=ends.length-i, until=ends[i], possible=rate*(until-at);
      if(needed<=possible)return at+Math.ceil(needed/rate);
      needed-=possible;
      at=until;
    }
    return null;
  }
  function overlap(ranges,a,b){
    let duration=0;
    for(const [left,right] of ranges){
      if(left>=b)break;
      duration+=Math.max(0,Math.min(right,b)-Math.max(left,a));
    }
    return duration;
  }
  function makeTree(target,at,old){
    const baseGrowth=Number.isFinite(old?.baseGrowth)?Math.max(0,old.baseGrowth):0;
    return {id:target.id,forestId:target.forestId || rules.forestId,variant:target.variant,x:target.x,z:target.z,
      rulesVersion:rules.version,price:old?0:target.price,plantedAt:at,sproutedAt:old?.sproutedAt ?? null,
      sproutedBy:old?.sproutedBy ?? null,paid:0,debt:0,pending:true,activeMinutes:0,growth:baseGrowth,
      history:Array.isArray(old?.history)?old.history.slice():[],forecast:{minutesToSprout:0}};
  }
  function validTarget(target){
    return target && identifier(target.id) && identifier(target.variant)
      && (target.forestId==null || target.forestId===rules.forestId)
      && Number.isFinite(target.x) && Number.isFinite(target.z) && Number.isFinite(target.price)
      && target.price>=0 && Number.isSafeInteger(amount(target.price));
  }
  function acceptedReviews(reviews,now){
    const result=new Map();
    for(const r of reviews){
      if(!r || !identifier(r.id) || !identifier(r.sessionId) || !stamp(r.at) || r.at>now)continue;
      if(r.depth!=null && !(Number.isInteger(r.depth) && r.depth>=1 && r.depth<=5))continue;
      const previous=result.get(r.sessionId);
      if(!previous || byTime(previous,r)<0)result.set(r.sessionId,r);
    }
    return result;
  }

  function replay({now=Date.now(),sessions=[],reviews=[],walletEvents=[],inherited=[],dayOf=dateKey}={}){
    const plants=new Map(), paidUnits=new Map(), entries=[], commands=[], seenSessions=new Set();
    const currentReviews=acceptedReviews(reviews,now);
    let nextAt=Infinity;
    for(const old of inherited){
      if(!old || !stamp(old.plantedAt) || old.plantedAt>now || plants.has(old.id))continue;
      const target={...old,price:0};
      if(!validTarget(target))continue;
      const tree=makeTree(target,old.plantedAt,old);
      tree.sproutedAt=stamp(old.sproutedAt)?old.sproutedAt:old.plantedAt;
      plants.set(tree.id,tree);paidUnits.set(tree.id,0);
    }
    const archivedRows=new Map([...plants.values()].map(t=>[t.id,new Map(t.history.map((h,i)=>[h.sessionId,i]))]));
    const ordered=sessions.filter(s=>s && identifier(s.id) && stamp(s.startedAt) && s.target && identifier(s.target.id))
      .slice().sort((a,b)=>a.startedAt-b.startedAt || compareId(a.id,b.id));
    for(const s of ordered){
      if(seenSessions.has(s.id))continue;
      seenSessions.add(s.id);
      if(s.startedAt>now){nextAt=Math.min(nextAt,s.startedAt);continue;}
      let tree=plants.get(s.target.id);
      if(!tree){
        if(!validTarget(s.target))continue;
        tree=makeTree(s.target,s.startedAt);plants.set(tree.id,tree);paidUnits.set(tree.id,0);
      }
      const deadline=Math.min(stamp(s.until)?s.until:Infinity,stamp(s.endedAt)?s.endedAt:Infinity);
      let endedAt=deadline<=now?Math.max(deadline,s.startedAt):null;
      let end=endedAt ?? now;
      const source=Array.isArray(s.active)?s.active:[];
      // An incomplete imported snapshot is not an unlimited timer. A running segment
      // must carry its own end, a session deadline, or the original work-time budget.
      const bounded=Number.isFinite(deadline) || (stamp(s.totalMs) && s.totalMs>0)
        ?source:source.filter(pair=>Array.isArray(pair) && stamp(pair[1]));
      let pauses=intervals(s.pauses,s.startedAt,end);
      let active=subtract(intervals(bounded,s.startedAt,end),pauses);
      const budgetEnd=endpointAtBudget(active,s.totalMs);
      if(budgetEnd!=null){
        endedAt=end=budgetEnd;
        active=intervals(active,s.startedAt,end);
        pauses=intervals(pauses,s.startedAt,end);
      }
      const candidate=currentReviews.get(s.id);
      const review=endedAt!=null && candidate?.at>=endedAt?candidate:null;
      const manual=intervals(review?.distractions,s.startedAt,end);
      const credited=subtract(active,manual), activeMs=total(active), creditedMs=total(credited);
      const depth=review?.depth ?? null;
      const row={sessionId:s.id,plantId:tree.id,startedAt:s.startedAt,endedAt,card:s.card || '',title:s.title || '',
        day:dayOf(s.startedAt),endDay:endedAt==null?null:dayOf(endedAt),live:endedAt==null,depth,
        factor:rules.factors[depth ?? 0],reviewId:review?.id ?? null,reviewedAt:review?.at ?? null,
        activeIntervals:active,pauseIntervals:pauses,distractions:manual,
        wallMinutes:(end-s.startedAt)/MINUTE,activeMinutes:activeMs/MINUTE,pauseMinutes:total(pauses)/MINUTE,
        distractionMinutes:(activeMs-creditedMs)/MINUTE,creditedMinutes:creditedMs/MINUTE,
        postSproutMinutes:0,postSproutCreditedMinutes:0,growth:0,deposit:0,earned:coins(activeMs),invested:0,freeEarned:0};
      // If importing a ready-made historical row an active continuation can supersede
      // that same row, but a plant still has one entry for each distinct work interval.
      const previous=archivedRows.get(tree.id)?.get(s.id) ?? -1;
      if(previous>=0)tree.history[previous]=row;else tree.history.push(row);
      const entry={id:s.id,row,tree,credited,deadline,invested:0,post:0,qualityMs:0};
      entries.push(entry);
      commands.push({at:s.startedAt,id:s.id,kind:'start',entry});
      for(const [left,right] of active){
        commands.push({at:left,id:s.id,kind:'begin',entry},{at:right,id:s.id,kind:'end',entry});
      }
      if(endedAt==null)nextAt=Math.min(nextAt,deadline);
      const open=bounded.find(range=>Array.isArray(range) && stamp(range[0]) && range[0]<=now && (range[1]==null || range[1]>now));
      const paused=Array.isArray(s.pauses) && s.pauses.some(range=>Array.isArray(range)
        && stamp(range[0]) && range[0]<=now && (range[1]==null || range[1]>now));
      if(endedAt==null && open && !paused){
        entry.runsUntil=Math.min(deadline,open[1] ?? Infinity,
          stamp(s.totalMs)?now+Math.max(0,s.totalMs-activeMs):Infinity);
        nextAt=Math.min(nextAt,entry.runsUntil,now+1000);
      }
    }

    const transactions=walletEvents.filter(e=>e && identifier(e.id) && stamp(e.at) && Number.isFinite(e.coins))
      .slice().sort(byTime);
    const seenReceipts=new Set(),unlocked=new Set();
    for(const event of transactions){
      if(seenReceipts.has(event.id))continue;
      seenReceipts.add(event.id);
      if(event.at>now){nextAt=Math.min(nextAt,event.at);continue;}
      if(!Number.isSafeInteger(amount(event.coins)))continue;
      commands.push({at:event.at,id:event.id,kind:event.coins>=0?'credit':'purchase',event});
    }
    // Apply accrued income before any spending at the same instant. Equal-time
    // confirmed starts share a deterministic ID order regardless of cloud delivery.
    const order={end:0,credit:1,start:2,purchase:3,begin:4};
    commands.sort((a,b)=>a.at-b.at || order[a.kind]-order[b.kind] || compareId(a.id,b.id));
    const working=new Map(), walletHistory=[];
    let balance=0, last=commands[0]?.at ?? now;
    function debt(tree){return amount(tree.price)-paidUnits.get(tree.id);}
    function sprout(tree,at,id){
      if(tree.sproutedAt==null){tree.sproutedAt=at;tree.sproutedBy=id;}
    }
    function accrue(start,end){
      const duration=end-start;
      if(!duration)return;
      for(const [tree,workers] of working){
        const n=workers.size,owed=debt(tree),payment=Math.min(owed,n*duration);
        const sorted=[...workers.values()].sort((a,b)=>compareId(a.id,b.id));
        const whole=Math.floor(payment/n),remainder=payment%n;
        if(payment && payment===owed)sprout(tree,start+Math.ceil(owed/n),sorted[(owed-1)%n].id);
        paidUnits.set(tree.id,paidUnits.get(tree.id)+payment);
        for(const [index,entry] of sorted.entries()){
          const contributed=whole+(index<remainder?1:0);
          entry.invested+=contributed;
          entry.post+=duration-contributed;
          entry.qualityMs+=overlap(entry.credited,start+contributed,end);
          balance+=duration-contributed;
          walletHistory.push({id:entry.id,sessionId:entry.id,plantId:tree.id,kind:'work',from:start,at:end,
            earned:coins(duration),invested:coins(contributed),coins:coins(duration-contributed),balance:coins(balance)});
        }

      }
    }
    for(const command of commands){
      accrue(last,command.at);last=command.at;
      const {entry,event,at,kind}=command;
      if(kind==='begin'){
        if(!working.has(entry.tree))working.set(entry.tree,new Map());
        working.get(entry.tree).set(entry.id,entry);
      }else if(kind==='end'){
        const group=working.get(entry.tree);
        group?.delete(entry.id);
        if(group?.size===0)working.delete(entry.tree);
      }else if(kind==='start'){
        const tree=entry.tree,owed=debt(tree),paid=Math.min(balance,owed);
        balance-=paid;paidUnits.set(tree.id,paidUnits.get(tree.id)+paid);
        entry.row.deposit=coins(paid);
        if(!debt(tree))sprout(tree,at,entry.id);
        if(owed)walletHistory.push({id:entry.id,at,kind:'deposit',plantId:tree.id,sessionId:entry.id,coins:paid?-coins(paid):0,
          debt:coins(debt(tree)),balance:coins(balance),deferred:debt(tree)>0});
      }else{
        const delta=amount(event.coins),item=event.item;
        const accepted=balance+delta>=0 && !(event.purchase && item && unlocked.has(item));
        if(accepted){
          balance+=delta;
          if(event.purchase && item)unlocked.add(item);
        }
        walletHistory.push({id:event.id,at,kind,item,accepted,coins:accepted?coins(delta):0,balance:coins(balance)});
      }
    }
    const futureWork=new Map();
    for(const entry of entries){
      if(Number.isFinite(entry.runsUntil) && entry.runsUntil>now){
        if(!futureWork.has(entry.tree))futureWork.set(entry.tree,[]);
        futureWork.get(entry.tree).push(entry.runsUntil);
      }
      const row=entry.row;
      row.postSproutMinutes=entry.post/MINUTE;
      row.postSproutCreditedMinutes=entry.qualityMs/MINUTE;
      row.growth=entry.qualityMs*Math.round(10*row.factor)/(10*MINUTE);
      row.invested=coins(entry.invested);
      row.freeEarned=coins(amount(row.earned)-entry.invested);
    }
    let investedUnits=0;
    for(const tree of plants.values()){
      const paid=paidUnits.get(tree.id);
      investedUnits+=paid;
      tree.paid=coins(paid);tree.debt=coins(debt(tree));tree.pending=tree.sproutedAt==null;
      tree.history.sort((a,b)=>a.startedAt-b.startedAt || compareId(a.sessionId,b.sessionId));
      for(const row of tree.history){tree.activeMinutes+=row.activeMinutes || 0;tree.growth+=row.growth || 0;}
      tree.progress=tree.pending?0:Math.min(1,rules.sproutProgress+(1-rules.sproutProgress)*tree.growth/rules.matureGrowth);
      tree.forecast={minutesToSprout:debt(tree)/MINUTE,
        sproutAt:forecastSprout(tree,debt(tree),futureWork.get(tree) || [],now)};
      if(tree.pending && tree.forecast.sproutAt!=null)nextAt=Math.min(nextAt,tree.forecast.sproutAt);
    }
    return {coins:coins(balance),invested:coins(investedUnits),
      trees:[...plants.values()].sort((a,b)=>a.plantedAt-b.plantedAt || compareId(a.id,b.id)),
      walletHistory,unlockedItems:[...unlocked].sort(),nextAt};
  }

  const api=Object.freeze({rules,replay});
  root.GroveLedger=api;
  if(typeof module!=='undefined' && module.exports)module.exports=api;
})(typeof window!=='undefined'?window:globalThis);
