// Pretend customers for a practice run: ready-made answers, no phone and no AI.
const LINES = {
  yes: ['identity_confirmed', { en: 'Yes, speaking', hi: 'जी हाँ, बोलिए', mr: 'हो, बोला', ta: 'ஆமாம், சொல்லுங்கள்', te: 'అవును, చెప్పండి', kn: 'ಹೌದು, ಹೇಳಿ', ml: 'അതെ, പറയൂ' }],
  time: ['needs_time', { en: 'My salary is late, I need some time', hi: 'सैलरी देर से आएगी, थोड़ा समय चाहिए', mr: 'पगार उशिरा येणार आहे, थोडा वेळ हवा आहे', ta: 'சம்பளம் தாமதமாகும், கொஞ்சம் நேரம் வேண்டும்', te: 'జీతం ఆలస్యంగా వస్తుంది, కొంచెం సమయం కావాలి', kn: 'ಸಂಬಳ ತಡವಾಗುತ್ತದೆ, ಸ್ವಲ್ಪ ಸಮಯ ಬೇಕು', ml: 'ശമ്പളം വൈകും, കുറച്ച് സമയം വേണം' }],
  ok: ['accepts_plan', { en: 'Yes, that works', hi: 'हाँ, यह ठीक है', mr: 'हो, चालेल', ta: 'சரி, அது போதும்', te: 'సరే, అది బాగుంది', kn: 'ಸರಿ, ಅದು ಆಗುತ್ತದೆ', ml: 'ശരി, അത് മതി' }],
  much: ['rejects_plan', { en: 'That is too much for today', hi: 'आज इतना नहीं हो पाएगा', mr: 'आज एवढे जमणार नाही', ta: 'இன்று அவ்வளவு முடியாது', te: 'ఈరోజు అంత కుదరదు', kn: 'ಇಂದು ಅಷ್ಟು ಆಗುವುದಿಲ್ಲ', ml: 'ഇന്ന് അത്രയും പറ്റില്ല' }],
  today: ['can_pay_today', { en: 'Okay, I will pay today', hi: 'ठीक है, आज भर देंगे', mr: 'ठीक आहे, आजच पैसे भरू', ta: 'சரி, இன்று செலுத்துகிறேன்', te: 'సరే, ఈరోజు చెల్లిస్తాను', kn: 'ಸರಿ, ಇಂದು ಪಾವತಿಸುತ್ತೇನೆ', ml: 'ശരി, ഇന്ന് അടയ്ക്കാം' }],
  job: ['hardship', { en: 'I lost my job', hi: 'मेरी नौकरी चली गई है', mr: 'माझी नोकरी गेली आहे', ta: 'எனக்கு வேலை போய்விட்டது', te: 'నా ఉద్యోగం పోయింది', kn: 'ನನ್ನ ಕೆಲಸ ಹೋಗಿದೆ', ml: 'എന്റെ ജോലി പോയി' }],
  paid: ['already_paid', { en: 'I already paid this', hi: 'यह किस्त तो भर दी है', mr: 'हा हप्ता आधीच भरला आहे', ta: 'இதை ஏற்கனவே செலுத்திவிட்டேன்', te: 'ఇది ఇప్పటికే చెల్లించాను', kn: 'ಇದನ್ನು ಈಗಾಗಲೇ ಪಾವತಿಸಿದ್ದೇನೆ', ml: 'ഇത് നേരത്തെ അടച്ചതാണ്' }],
  person: ['wants_human', { en: 'I want to talk to a real person', hi: 'मुझे किसी इंसान से बात करनी है', mr: 'मला माणसाशी बोलायचे आहे', ta: 'நான் ஒரு நபருடன் பேச வேண்டும்', te: 'నేను ఒక మనిషితో మాట్లాడాలి', kn: 'ನಾನು ಒಬ್ಬ ವ್ಯಕ್ತಿಯೊಂದಿಗೆ ಮಾತನಾಡಬೇಕು', ml: 'എനിക്ക് ഒരാളോട് സംസാരിക്കണം' }],
  wrong: ['wrong_person', { en: 'No, wrong number', hi: 'नहीं, यह गलत नंबर है', mr: 'नाही, हा चुकीचा नंबर आहे', ta: 'இல்லை, இது தவறான எண்', te: 'కాదు, ఇది తప్పు నంబర్', kn: 'ಇಲ್ಲ, ಇದು ತಪ್ಪು ಸಂಖ್ಯೆ', ml: 'അല്ല, ഇത് തെറ്റായ നമ്പറാണ്' }],
  bye: ['unclear', { en: 'No, thank you', hi: 'नहीं, धन्यवाद', mr: 'नाही, धन्यवाद', ta: 'இல்லை, நன்றி', te: 'లేదు, ధన్యవాదాలు', kn: 'ಇಲ್ಲ, ಧನ್ಯವಾದ', ml: 'ഇല്ല, നന്ദി' }],
};
const PEOPLE = [
  ['yes', 'time', 'ok', 'bye'], ['yes', 'today', 'bye'], ['yes', 'job', 'bye'], ['yes', 'time', 'much', 'ok', 'bye'],
  [], ['yes', 'paid', 'bye'], ['yes', 'person', 'bye'], ['wrong'],
];

// What pretend customer number n says, and a stand-in brain that knows what it means.
export function pretend(n, lang) {
  const script = PEOPLE[n % PEOPLE.length].map((key) => ({ intent: LINES[key][0], english: LINES[key][1].en, text: LINES[key][1][lang] }));
  let turn = 0;
  const brain = async () => {
    const { intent, english } = script[turn];
    turn += 1;
    return { intent, english, language: lang, reply: '' };
  };
  return { lines: script.map((l) => l.text), brain };
}
