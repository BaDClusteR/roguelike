/** The words of every station, its short name and what the Courier thinks of it. */
export const radioTexts = {
  "radio.weather.name": "метеостанция",
  "radio.weather.text":
    "…станция Северная. Температура минус четыре. Ветер северный, девять метров в секунду. Следующая сводка через час. Станция Северная. Температура минус четыре…",
  "radio.weather.thought": "Автомат. Погоду читать некому, а он читает.",
  "radio.weather.note": "автомат, сводка каждый час",
  "radio.beacon.name": "маяк",
  "radio.beacon.text":
    "(длинный гудок) …четыре. (длинный гудок) …четыре. (тишина) …четыре. (длинный гудок) …четыре…",
  "radio.beacon.thought": "Гудок и одно и то же число. Корабли давно ушли, а берег всё зовёт.",
  "radio.beacon.note": "гудок и число",
  "radio.numbers.name": "цифры",
  "radio.numbers.text":
    "…сорок один. Семь. Семь. Девятнадцать. Ноль. Конец группы. Повторяю. Сорок один. Семь. Семь. Девятнадцать…",
  "radio.numbers.thought": "Женский голос, одни цифры. Кому-то это нужно.",
  "radio.numbers.note": "женский голос, цифры",
  "radio.concert.name": "концерт",
  "radio.concert.text":
    "…(играет пианино) …а теперь по просьбе второго цеха… (женский голос поёт, слов почти не разобрать) …и снова с вами…",
  "radio.concert.thought": "Песня. Я её знаю. Откуда?",
  "radio.concert.note": "песни по заявкам",
  "radio.convoy.name": "обоз",
  "radio.convoy.text":
    "Пятый, у моста чисто. Заводи вторую. …Понял, завожу. У нас колесо. …Какое ещё колесо? …Уже никакого.",
  "radio.convoy.thought": "Близко. На УКВ далеко не докричишься.",
  "radio.convoy.note": "обоз переговаривается",
  "radio.pass.name": "Перевал",
  "radio.pass.text":
    "…соль привезли, говорю. Соль. …Какая боль? …Соль! …А. Соль возьмём. Боль у нас своя. …Приём.",
  "radio.pass.thought": "Это Перевал. До них рукой подать.",
  "radio.pass.note": "Перевал болтает",
  "radio.forecast.name": "прогноз",
  "radio.forecast.text":
    "…говорит метеослужба. Прогноз на сутки. {parts} Следующий выпуск через час…",
  "radio.forecast.thought": "Кто-то ещё смотрит на небо и записывает.",
  "radio.forecast.note": "метеослужба, прогноз на сутки",
  "radio.forecast.part.night": "Ночью",
  "radio.forecast.part.morning": "Утром",
  "radio.forecast.part.day": "Днём",
  "radio.forecast.part.evening": "Вечером",
  "radio.forecast.kind.clear": "ясно, без осадков.",
  "radio.forecast.kind.overcast": "облачно, без осадков.",
  "radio.forecast.kind.rain": "дождь.",
  "radio.forecast.kind.fog": "туман, видимость плохая.",
  "radio.forecast.kind.storm": "гроза, ветер порывистый.",
  "radio.forecast.strong.overcast": "сплошная облачность, темно.",
  "radio.forecast.strong.rain": "сильный дождь.",
  "radio.forecast.strong.fog": "густой туман, видимость несколько метров.",
  "radio.forecast.strong.storm": "сильная гроза, ветер штормовой.",
  "radio.forecast.same": "{part} без изменений.",
} as const;
