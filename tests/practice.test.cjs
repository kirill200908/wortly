const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const C=require('../core.js');

// Run the actual controller, replacing rendering and browser I/O only.
function controller(){
  const source=fs.readFileSync(path.join(__dirname,'../app.js'),'utf8');
  const boundary=source.indexOf("  document.addEventListener('click'");
  assert.ok(boundary>0);
  const code=source.slice(0,boundary)+`
    render=()=>{};headerUpdate=()=>{};toast=()=>{};
    globalThis.api={setWords(words){data={schema:1,words,history:[]};},setSettings(value){settings={...settings,...value};},getSession(){return session;},getData(){return data;},startSession,currentGroup,sessionHeader,sessionView,submitTyped,rateMeaning,chooseOption,submitChoices,nextQuestion,matchView,matchSelect,addMeanings};
  })();`;
  const timers=[],storage=new Map();
  const context={Date,Math,Set,Map,Number,String,JSON,console,crypto:globalThis.crypto,setTimeout(callback){timers.push(callback);return timers.length;},clearTimeout(){},window:{Wortly:C,scrollTo(){}},history:{replaceState(){}},document:{querySelector(){return null;},querySelectorAll(){return [];}},localStorage:{getItem(key){return storage.get(key)||null;},setItem(key,value){storage.set(key,value);}}};
  vm.runInNewContext(code,context);
  return {...context.api,flush(){while(timers.length)timers.shift()();}};
}
const pairs=()=>[C.makeWord('die Bank','банк'),C.makeWord('die Bank','скамья')];
const outcomes=data=>Object.fromEntries(data.history.map(result=>[result.id,result.correct]));

test('typing covers both homonym ids once in either input order',()=>{
  const A=controller(),words=pairs();A.setWords(words);A.startSession('typing');
  assert.equal(A.getSession().ids.length,2);assert.equal(A.getSession().groups.length,1);
  assert.match(A.sessionHeader(),/0 \/ 2 пар/);
  A.submitTyped(['скамья',' банк ']);A.submitTyped(['банк','скамья']);
  assert.deepEqual(outcomes(A.getData()),{[words[0].id]:true,[words[1].id]:true});
  assert.equal(A.getData().history.length,2);A.nextQuestion();assert.equal(A.getSession().finished,true);
});
test('duplicate typed translation cannot credit the other homonym',()=>{
  const A=controller(),words=pairs();A.setWords(words);A.startSession('typing');A.submitTyped(['банк','банк']);
  assert.deepEqual(outcomes(A.getData()),{[words[0].id]:true,[words[1].id]:false});
  assert.equal(A.getData().words[0].correct,1);assert.equal(A.getData().words[1].lapses,1);
});
test('reverse-direction ambiguity also asks for the whole exact group',()=>{
  const A=controller(),words=[C.makeWord('das Schloss','замок'),C.makeWord('das Türschloss','замок')];
  A.setWords(words);A.setSettings({direction:'ru-de'});A.startSession('typing');
  assert.equal(A.currentGroup().prompt,'замок');assert.equal(A.currentGroup().meanings.length,2);
  A.submitTyped(['das Türschloss','Das Schloss']);
  assert.deepEqual(outcomes(A.getData()),{[words[0].id]:false,[words[1].id]:true});
});
test('cards keep independent ratings and cannot record a meaning twice',()=>{
  const A=controller(),words=pairs();A.setWords(words);A.startSession('cards');
  const group=A.currentGroup(),bank=group.meanings.findIndex(item=>item.text==='банк'),bench=group.meanings.findIndex(item=>item.text==='скамья');
  A.rateMeaning(bank,true);A.rateMeaning(bank,false);assert.equal(A.getSession().checked,false);
  A.rateMeaning(bench,false);assert.equal(A.getSession().checked,true);
  assert.deepEqual(outcomes(A.getData()),{[words[0].id]:true,[words[1].id]:false});assert.equal(A.getData().history.length,2);
});
test('choice enforces maximum N selections and allows changing a selection',()=>{
  const A=controller(),words=[...pairs(),C.makeWord('das Haus','дом')];A.setWords(words);A.startSession('choice');
  const s=A.getSession();s.index=s.groups.findIndex(group=>group.prompt==='die Bank');A.sessionView();
  const bank=s.options.indexOf('банк'),bench=s.options.indexOf('скамья'),house=s.options.indexOf('дом');
  A.chooseOption(bank);A.chooseOption(house);A.chooseOption(bench);
  assert.equal(s.choices.length,2);assert.equal(s.choices.includes(bench),false);assert.equal(A.getData().history.length,0);
  A.chooseOption(house);A.chooseOption(bench);A.submitChoices();
  assert.deepEqual(outcomes(A.getData()),{[words[0].id]:true,[words[1].id]:true});
});
test('choice preserves correctly selected meaning when another selection is wrong',()=>{
  const A=controller(),words=[...pairs(),C.makeWord('das Haus','дом')];A.setWords(words);A.startSession('choice');
  const s=A.getSession();s.index=s.groups.findIndex(group=>group.prompt==='die Bank');A.sessionView();
  A.chooseOption(s.options.indexOf('банк'));A.chooseOption(s.options.indexOf('дом'));A.submitChoices();
  assert.deepEqual(outcomes(A.getData()),{[words[0].id]:true,[words[1].id]:false});
});
test('matching credits the exact discovered pair instead of the physical left tile id',()=>{
  const A=controller(),words=[C.makeWord('A','x'),C.makeWord('A','y'),C.makeWord('B','x'),C.makeWord('B','z')];
  A.setWords(words);A.startSession('match');A.matchView();
  A.matchSelect(words[1].id,'left');A.matchSelect(words[2].id,'right');
  assert.deepEqual(outcomes(A.getData()),{[words[0].id]:true});
  A.matchSelect(words[0].id,'left');A.matchSelect(words[0].id,'right');
  assert.equal(A.getData().history.length,1);assert.equal(A.getSession().matchErrors||0,0);
  assert.match(A.getSession().matchNotice,/уже найдено/);
  A.matchSelect(words[0].id,'left');A.matchSelect(words[1].id,'right');
  A.matchSelect(words[2].id,'left');A.matchSelect(words[0].id,'right');
  A.matchSelect(words[3].id,'left');A.matchSelect(words[3].id,'right');
  assert.equal(A.getSession().finished,true);assert.equal(A.getData().history.length,4);
  for(const word of words)assert.equal(outcomes(A.getData())[word.id],true);
});
test('a matching error is attributed once to the meaning later identified on that tile',()=>{
  const A=controller(),words=[...pairs(),C.makeWord('Haus','дом')];A.setWords(words);A.startSession('match');A.matchView();
  A.matchSelect(words[0].id,'left');A.matchSelect(words[2].id,'right');assert.equal(A.getData().history.length,0);A.flush();
  A.matchSelect(words[0].id,'left');A.matchSelect(words[1].id,'right');
  assert.deepEqual(outcomes(A.getData()),{[words[1].id]:false});
  A.matchSelect(words[1].id,'left');A.matchSelect(words[0].id,'right');
  A.matchSelect(words[2].id,'left');A.matchSelect(words[2].id,'right');
  assert.equal(A.getData().history.length,3);assert.equal(outcomes(A.getData())[words[0].id],true);assert.equal(A.getSession().finished,true);
});
test('retry and the pair budget preserve all meanings of the requested prompt',()=>{
  const A=controller(),words=pairs();A.setWords(words);A.setSettings({count:1});A.startSession('typing',[words[1].id]);
  assert.equal(A.getSession().ids.length,2);assert.equal(A.currentGroup().meanings.length,2);
});
test('adding meanings is atomic at capacity and rejects an empty additional field',()=>{
  const A=controller();A.setWords([]);assert.equal(A.addMeanings('die Bank',['банк',' '],'A1').error,'empty');assert.equal(A.getData().words.length,0);
  const words=Array.from({length:9999},(_,i)=>C.makeWord('W'+i,'P'+i));A.setWords(words);
  assert.equal(A.addMeanings('die Bank',['банк','скамья'],'A1').error,'capacity');assert.equal(A.getData().words.length,9999);
});
test('adding meanings preserves exact pairs and skips only exact duplicates',()=>{
  const A=controller();A.setWords([]);const result=A.addMeanings('die Bank',['банк','скамья','банк'],'A1');
  assert.equal(result.added,2);assert.equal(result.duplicates,1);assert.equal(A.getData().history.length,0);
  assert.equal(C.validBackup(A.getData()),true);
});
