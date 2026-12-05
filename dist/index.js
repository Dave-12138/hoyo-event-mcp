#!/usr/bin/env node
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { NodeHtmlMarkdown } from "node-html-markdown";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
// src/config.ts
var SERVER_NAME = "hoyo-event";
var SERVER_VERSION = "0.1.0";
/** 默认缓存十分钟。 */
var DEFAULT_CACHE_TTL_MS = 6e5;
/** 单个公告请求的默认超时时间。 */
var DEFAULT_REQUEST_TIMEOUT_MS = 1e4;
/** 一次抓取全部游戏的默认总超时时间。 */
var DEFAULT_TOTAL_TIMEOUT_MS = 2e4;
var GAME_KEYS = [
	"genshin",
	"hsr",
	"zzz"
];
var GAME_NAME_ORDER = [
	"原神",
	"崩铁",
	"绝区零"
];
var GAME_NAMES = {
	genshin: "原神",
	hsr: "崩铁",
	zzz: "绝区零"
};
var GAME_NAME_TO_KEY = {
	原神: "genshin",
	崩铁: "hsr",
	绝区零: "zzz"
};
var ConfigError = class extends Error {
	constructor(message) {
		super(message);
		this.name = "ConfigError";
	}
};
var GAME_DEFAULTS = {
	genshin: {
		key: "genshin",
		name: GAME_NAMES.genshin,
		apiBase: "https://hk4e-ann-api.mihoyo.com",
		apiPath: "/common/hk4e_cn/announcement/api/getAnnList",
		contentApiPath: "/common/hk4e_cn/announcement/api/getAnnContent",
		query: {
			game: "hk4e",
			gameBiz: "hk4e_cn",
			bundleId: "hk4e_cn",
			uid: "100003872",
			level: "60",
			region: "cn_gf01",
			platform: "pc",
			channelId: "1"
		}
	},
	hsr: {
		key: "hsr",
		name: GAME_NAMES.hsr,
		apiBase: "https://hkrpg-ann-api.mihoyo.com",
		apiPath: "/common/hkrpg_cn/announcement/api/getAnnList",
		contentApiPath: "/common/hkrpg_cn/announcement/api/getAnnContent",
		query: {
			game: "hkrpg",
			gameBiz: "hkrpg_cn",
			bundleId: "hkrpg_cn",
			uid: "103128907",
			level: "70",
			region: "prod_gf_cn",
			platform: "pc",
			channelId: "1"
		}
	},
	zzz: {
		key: "zzz",
		name: GAME_NAMES.zzz,
		apiBase: "https://announcement-api.mihoyo.com",
		apiPath: "/common/nap_cn/announcement/api/getAnnList",
		contentApiPath: "/common/nap_cn/announcement/api/getAnnContent",
		query: {
			game: "nap",
			gameBiz: "nap_cn",
			bundleId: "nap_cn",
			uid: "10408661",
			level: "60",
			region: "prod_gf_cn",
			platform: "pc",
			channelId: "1"
		}
	}
};
var ENV_PREFIXES = {
	genshin: "HOYO_EVENT_GENSHIN",
	hsr: "HOYO_EVENT_HSR",
	zzz: "HOYO_EVENT_ZZZ"
};
function loadConfig(env = process.env) {
	const apiBaseOverride = readString(env, "HOYO_EVENT_API_BASE");
	if (apiBaseOverride !== void 0) normalizeApiBase(apiBaseOverride, "HOYO_EVENT_API_BASE");
	const games = {};
	for (const key of GAME_KEYS) games[key] = loadGameConfig(key, env, apiBaseOverride);
	return {
		games,
		cacheTtlMs: readInt(env, "HOYO_EVENT_CACHE_TTL_MS", DEFAULT_CACHE_TTL_MS, 0, 864e5),
		requestTimeoutMs: readInt(env, "HOYO_EVENT_REQUEST_TIMEOUT_MS", DEFAULT_REQUEST_TIMEOUT_MS, 1e3, 12e4),
		totalTimeoutMs: readInt(env, "HOYO_EVENT_TOTAL_TIMEOUT_MS", DEFAULT_TOTAL_TIMEOUT_MS, 1e3, 18e4),
		timezoneOffsetHours: readInt(env, "HOYO_EVENT_TIMEZONE_OFFSET", 8, -12, 14)
	};
}
function buildAnnouncementUrl(game) {
	return buildApiUrl(game, game.apiPath);
}
function buildContentUrl(game) {
	return buildApiUrl(game, game.contentApiPath);
}
function buildApiUrl(game, apiPath) {
	const url = new URL(`${game.apiBase.replace(/\/+$/, "")}${apiPath}`);
	for (const [key, value] of Object.entries(game.query)) url.searchParams.set(key, value);
	return url.toString();
}
function loadGameConfig(key, env, apiBaseOverride) {
	const defaults = GAME_DEFAULTS[key];
	const prefix = ENV_PREFIXES[key];
	const uid = readDigits(env, `${prefix}_UID`, defaults.query.uid, 1, 9999999999);
	const level = readDigits(env, `${prefix}_LEVEL`, defaults.query.level, 1, 100);
	const channelId = readDigits(env, `${prefix}_CHANNEL_ID`, defaults.query.channelId, 0, 100);
	const region = readString(env, `${prefix}_REGION`) ?? defaults.query.region;
	const platform = readString(env, `${prefix}_PLATFORM`) ?? defaults.query.platform;
	return {
		key,
		name: defaults.name,
		apiBase: normalizeApiBase(apiBaseOverride ?? defaults.apiBase, "HOYO_EVENT_API_BASE"),
		apiPath: defaults.apiPath,
		contentApiPath: defaults.contentApiPath,
		query: {
			game: defaults.query.game,
			game_biz: defaults.query.gameBiz,
			lang: "zh-cn",
			bundle_id: defaults.query.bundleId,
			channel_id: String(channelId),
			level: String(level),
			platform,
			region,
			uid: String(uid)
		}
	};
}
function readString(env, name) {
	const raw = env[name];
	if (raw === void 0) return;
	const value = raw.trim();
	return value.length > 0 ? value : void 0;
}
function readInt(env, name, fallback, min, max) {
	const raw = readString(env, name);
	if (raw === void 0) return fallback;
	if (!/^-?\d+$/.test(raw)) throw new ConfigError(`${name} 必须是 ${min} 到 ${max} 之间的整数，当前值为“${raw}”。`);
	const value = Number(raw);
	if (!Number.isSafeInteger(value) || value < min || value > max) throw new ConfigError(`${name} 必须是 ${min} 到 ${max} 之间的整数，当前值为“${raw}”。`);
	return value;
}
function readDigits(env, name, fallback, min, max) {
	const raw = readString(env, name);
	if (raw === void 0) return Number(fallback);
	if (!/^\d+$/.test(raw)) throw new ConfigError(`${name} 必须是由数字组成的整数，当前值为“${raw}”。`);
	const value = Number(raw);
	if (!Number.isSafeInteger(value) || value < min || value > max) throw new ConfigError(`${name} 必须是 ${min} 到 ${max} 之间的整数，当前值为“${raw}”。`);
	return value;
}
function normalizeApiBase(raw, name) {
	let url;
	try {
		url = new URL(raw);
	} catch {
		throw new ConfigError(`${name} 不是合法的 URL：“${raw}”。`);
	}
	if (url.protocol !== "http:" && url.protocol !== "https:") throw new ConfigError(`${name} 只支持 http 或 https 地址。`);
	if (url.search.length > 0 || url.hash.length > 0) throw new ConfigError(`${name} 不能包含查询参数或片段。`);
	url.pathname = url.pathname.replace(/\/+$/, "");
	return url.toString().replace(/\/$/, "");
}
// node_modules/entities/dist/decode-codepoint.js
/**
* C1 Unicode control character reference replacements (code points 128-159).
* Index i gives the replacement for code point 128+i; 0 means "no replacement".
*/
var c1 = [
	8364,
	0,
	8218,
	402,
	8222,
	8230,
	8224,
	8225,
	710,
	8240,
	352,
	8249,
	338,
	0,
	381,
	0,
	0,
	8216,
	8217,
	8220,
	8221,
	8226,
	8211,
	8212,
	732,
	8482,
	353,
	8250,
	339,
	0,
	382,
	376
];
/**
* True for NUL, UTF-16 surrogates, and values past U+10FFFF.
* @param codePoint Unicode code point to check.
*/
function isInvalidCodePoint(codePoint) {
	return codePoint === 0 || codePoint >= 55296 && codePoint <= 57343 || codePoint > 1114111;
}
/**
* Replace the given code point with U+FFFD if it is NUL (0), a surrogate, or
* outside the valid Unicode range. Code points in the C1 controls range
* (128-159) are remapped to their Windows-1252 equivalents, following the
* HTML spec. All other code points are returned unchanged.
* @param codePoint Unicode code point to convert.
*/
function replaceCodePoint(codePoint) {
	if (isInvalidCodePoint(codePoint)) return 65533;
	if (codePoint >= 128 && codePoint <= 159) return c1[codePoint - 128] || codePoint;
	return codePoint;
}
/**
* Convert the code point of a decoded numeric entity to a string, replacing
* invalid values.
*
* Fast path for plain BMP code points: [1..0x7F] and [0xA0..0xD7FF] pass
* `replaceCodePoint` unchanged (no NUL, C1 remap, surrogate, or out-of-range
* handling) and fit a single charCode. 0xd760 = 0xD800 (the first surrogate)
* - 0xA0.
* @param codePoint Unicode code point to convert.
*/
function codePointToString(codePoint) {
	return codePoint - 1 >>> 0 < 127 || codePoint - 160 >>> 0 < 55136 ? String.fromCharCode(codePoint) : String.fromCodePoint(replaceCodePoint(codePoint));
}
// node_modules/entities/dist/generated/decode-data-html.js
/**
* Serialized decode data; the format is documented in
* `src/internal/decode-data-format.ts`. `[0]` is one-byte data (all char
* codes <= 0xFF: header, front-coded name suffixes, per-name metadata,
* cuckoo choice bits); `[1]` holds the replacement values.
*/
var htmlDecodeData = ["Q=¨`p0AEligMPacutebrevecircyfrgravelphamacrndogonpfpplyFunctionringscrsigntildeumlBackslashrvwedcyecausernoullistafropfrevescrumpeqCHcyOPYacutepitalDifferentialDyleyscaronedilirconintdotedillanterDotfrhiircleDotMinusPlusTimeslockwiseContourIntegralseCurlyDoubleQuoteQuoteolonengruentinttourIntegralpfroductunterClockwiseContourIntegralrossscrupCapDDotrahdJcyScyZcyaggerrrshvcaronyeltafriacriticalAcuteDotubleAcuteGraveTildemondfferentialDopftDotEqualubleContourIntegralDotwnArrowLeftArrowRightArrowTeeongLeftArrowRightArrowRightArrowRightArrowTeeUpArrowDownArrowVerticalBarwnArrowBarUpArrowBreveLeftRightVectorTeeVectorVectorBarRightTeeVectorVectorBarTeeArrowarrowscrtrokENGTHacutecaronircydotfrgravelementmacrptySmallSquareVerySmallSquareogonpfpsilonqualTildeilibriumscrimtaumlxistsponentialEFcyfrilledSmallSquareVerySmallSquareopfrAlluriertrfscrGJcyTammadbrevecedilircydotfrgopfreaterEqualLessFullEqualGreaterLessSlantEqualTildescrtHARDcyacektcircfrilbertSpaceopfrizontalLinescrtrokumpDownHumpEqualIEcyJligOcyacutecircydotfrgravemacrginaryIpliesntegralrsectionvisibleCommaTimesogonpftascrtildeukcymlJcircyfropfscrercyukcyKHcyJcyappacedilyfropfscrLJcyTacutembdangplacetrfrrcaronedilyeftAngleBracketrrowBarRightArrowCeilingDoubleBracketwnTeeVectorVectorBarFloorRightArrowVectorTeeArrowVectorriangleBarEqualUpDownVectorTeeVectorVectorBarVectorBararrowrightarrowssEqualGreaterFullEqualGreaterLessSlantEqualTildefrleftarrowmidotongLeftArrowRightArrowRightArrowleftarrowrightarrowrightarrowpfwerLeftArrowRightArrowscrhtroktMapcyediumSpacellintrffrinusPlusopfscruNJcyacutecaronedilyegativeMediumSpaceThickSpacenSpaceVeryThinSpacestedGreaterGreaterLessLesswLinefroBreaknBreakingSpacepftCongruentupCapDoubleVerticalBarElementqualTildexistsGreaterEqualFullEqualGreaterLessSlantEqualTildeHumpDownHumpEqualLeftTriangleBarEqualssEqualGreaterLessSlantEqualTildeNestedGreaterGreaterLessLessPrecedesEqualSlantEqualReverseElementightTriangleBarEqualSquareSubsetEqualpersetEqualubsetEqualcceedsEqualSlantEqualTildepersetEqualTildeEqualFullEqualTildeVerticalBarscrtildeuOEligacutecircydblacfrgravemacregaicronopfpenCurlyDoubleQuoteQuoterscrlashtildemesumlverBarraceketParenthesisPartialDcyfrhiilusMinusoincareplanepfrecedesEqualSlantEqualTildeimeoductportionalscriQUOTfropfscrRBarrEGacutengrrtlcaronedilyeverseElementquilibriumUpEquilibriumfrhoightAngleBracketrrowBarLeftArrowCeilingDoubleBracketwnTeeVectorVectorBarFloorTeeArrowVectorriangleBarEqualUpDownVectorTeeVectorVectorBarVectorBararrowopfundImpliesrightarrowscrhuleDelayedSHCHcycyOFTcyacutecaronedilircyfrhortDownArrowLeftArrowRightArrowUpArrowigmamallCircleopfqrtuareIntersectionSubsetEqualpersetEqualUnionscrtarubsetEqualcceedsEqualSlantEqualTildehThatmpersetEqualsetTHORNRADESHcycyabucaronedilyfrhereforetaickSpacenSpaceildeEqualFullEqualTildeopfripleDotscrtrokUacuterrocirbrcyevecircydblacfrgravemacrnderBarraceketParenthesisionPlusogonpfpArrowBarDownArrowDownArrowEquilibriumTeeArrowarrowdownarrowperLeftArrowRightArrowsilonringscrtildeumlVDashbarcydashleerbarticalBarLineSeparatorTildeyThinSpacefropfscrvdashWcircedgefropfscrXfriopfscrYAcyIcyUcyacutecircyfropfscrumlZHcyacutecaronydoteroWidthSpacetafropfscraacutebrevecEdircuteyeligfrgravelefsymphphamacrlgpndanddslopevgelemsdaabcdefghrtvbdsphtzarrogonpfpEacireidosproxeqringscrtympeqtildeumlwconintintbNotackcongepsilonprimesimeqrveewedgebrktbrkcongydquoecausemptyvpsirnoutahweenfrigcapircupodotplustimessqcuptartriangledownupuplusveewedgekarowlacklozengesquaretriangledownleftrightnkk12434ocknequivotopfttomwtiexDLRlrHDUduULRlrVHLRhlrboxdLRlrhDUduminusplustimesuLRlrvHLRhlrprimerevevbarscremiimeolbhsubulletmpEeqcacutepandbrcupcapupdotsretoncapsronedilircupssmdotedilmptyvnterdotfrhcyeckmarkiirEceqlearrowleftrightdRSastcircdashefnintmidscirlubsuitoloneqmmatpfnlementxesngdotintpfrodysrrarrossscrubepetdotudarrlreprsclarrppbrcapcapupdotorsrarrmlyeqprecsuccveewedgerenvearrowleftrightveewedwconintintylctydArrHaraggerlethrrshvbkarowlaccaronydaggerrrotseqegltamptyvfishtrharlriamondsuitsegammasinvideontimesonxjcylcornropollarpfteqdotminusplussquareublebarwedgewnarrowdownarrowsharpoonleftrightrbkarowcornropscryoltroktdotrifuarrharwanglezcyigrarreDDototacutestercaronircolonydotefDotrgravesdotlinterslsdotmacrptysetvsp134ngspogonpfparsllussilonvqcircolonsimlantgtrlessualsestivDDvparslrDotarrscrdotimtahumlroxclistpectationonentialefallingdotseqcyemalefiligligligriligjliglatligtnsnofopfrallkvpartintrac123456823534584556878slownscrgElacutemmadpbrevecircydotelqqslantsccdotollesfrggimeljcylEajnEapproxeqqsimopfravescrimeltccirdotlParquestrapproxrrdoteqlessqlesslesssimvertneqqnEhArrairsplfmiltrdcyrcirwbarcirceartsuitlliprconfrksearowwarowoarrmthtokleftarrowrightarrowpfrbarscrlashtrokybullpheniacutecircyecyxclffrgraveiiintntnfinotajligmacrgelinepartthofpedncarefintieodottcalegersrcallarhkprodocygonpftaprodquestscrinEdotsvvtildeukcymljcircyfrmathopfscrercyukcykappavcedilyfrgreenhcyjcyopfscrlAarrrrtailBarrEgHaracuteemptyvgranmbdangdlepquorrbfsfshklpplsimtltailesbarrbrkracekkeslducaronedililubydcaquorrdharusharsheftarrowtailharpoondownupleftarrowsrightarrowsharpoonssquigarrowthreetimesgqqslantsccdotorgessapproxdoteqgtrqgtrgtrsimfishtloorrgEhardulblkjcylarrcornerhardtrimidotoustachenEapproxeqqsimoangrrbrkngleftarrowrightarrowmapstorightarrowoparrowleftrightparflustimeswastbarzengefparltrarrcornerhardmtrisaquocrhimegqbuortroktccirdothreeimeslarrquestrPariefurdsharuharvertneqqnEmDDotacrletesepstodownleftuprkercommaydasheasuredanglefrhoicrodastcirdotnusbdulcpdrnplusodelspfpscrtposultimapmapnGgtvLeftarrowrightarrowltvRightarrowVDashdashablacutengpEidosproxturalsbspumpecapronedilongdotupydasheArrarhkrowdotquivsearimxistsfrgEeqqslantssimtrhArrarrparisdvjcylArrEarrdreftarrowrightarrowqqslantsssimtriemidopftinEdotvabcnivabcparallelsltolintrcueeceqrArrarrcwightarrowtriesccueerhortmidparallelimeqmidparqsubepeubEeseteqqcceqpEeseteqqtglildelgrianglelefteqrightequmerospvDashHarrapdashgetinfinlArretrierArrtriesimwArrarhkrownearoSacutestcircydashblacivotsoldeligfcirrgonravethbarmintlarrcirrossinetmacregaicrondnusopfparerplusrarrderoffmigoforslopevscrlasholtildemesasumlvbarparallelsimltcyercntiodmilptenkfrhivmmatoneitchforkvlanckhkvusacirbcirdouemnsimtwomointintpfundrEapcueecapproxcurlyeqeqnapproxeqqsimsimimesnEapsimodfalarlinesurfptosimurelscriuncspqfrintopfprimescruaternionsintesteqotrAarrrrtailBarrHaraceutedicemptyvngdelequorrapbfscfshklpplsimtlwtailionalsbarrbrkracekkeslducaronedililubydcaldharquorshealinepartsctgfishtloorrhardulovightarrowtailharpoondownupleftarrowsharpoonsrightarrowssquigarrowthreetimesngsingdotseqlarrharmmoustachenmidoangrrbrkparflustimespargtpolintrarrsaquocrhqbuorthreeimesriefltriuluharxsacutebquocEaproncueedilircnEapsimpolintsimydotbeeArrarhkrowctmiswartminusnxtfrownharpchcyyortmidparallelyigmafvmdoteqgElEneplusrarrlarrmallsetminusshpeparslidletesoftcylbarpfpadesuitrqcapsupssubeseteqpesetequareffrarrscretmnmiletarftarfraightepsilonphinsubEdotedotmultnEeplusrarrseteqqneqqimubpccapproxcurlyeqeqnapproxeqqsimsimmngp123EdotsubedothsolublarrmultnEeplusseteqqneqqimubpwArrarhkrownwarzligtargetubrkcaronedilydotelrecfrhere4foretasymvickapproxsimnspkapsimornildemesbardntoeapbotcirforksaprimeradeiangledownlefteqqrighteqdoteminusplussbtimepeziumscryhcytrokwixtoheadleftarrowrightarrowuArrHaracuterrbrcyevecircydarrblacharfishtrgraveharlrblklcornerroptrimacrlogonpfparrowdownarrowharpoonleftrightlussihlonuparrowsrcornerropingtriscrtdotilderifuarrmlwanglevArrBarvDashangrtrepsilonkappanothingphiiroptorhosigmaubsetneqqpsetneqqthetariangleleftrightcydasheebareqlliprbartfrltrinsubpopfproprtriscrubnEepnEezigzagwcircedbargeqierpfropfpreathscrxcapircupdtrifrhArrarrilArrarrmapnisodotpflustimerArrarrscrqcupuplustriveewedgeyacuteycircyenfricyopfscrucymlzacutecaronydoteetrftafrhcyigrarropfscrwjnjC(D%D($(D'%$$ED($'$'$%$'%E$/D'$F%'D(D&#,%%&&$%$)%+%%$E$F$'$&$(#'D&$(%$&4%($(E'%&%($&$)%*$%$%$+)()')($:&5-($'($%*&&&/%%&)%@$'$F$%&&#%%)$&$&$&$(%%%&$(%$$%&%$E$2.&0,.(.(&'%.$F%$&&&(%6)&+*),---&*/1---)-.&)*+,).%*,&,*'('2+,+)1&'1,)2&'&*('($F%'#&D%D($(E&%$$&$ED($)$'%1(2$'%E$)$'((&+$&%%$%D&$(%-#&$E$3)2$F%'%+$&#'D$$'($$($(%&%$$&$E$$$F$./'*,***'*-*($F$$#)$'%$$'$%$.$&%/$&%'$.'(#'$'$&D(D'%$$&$%D($$%&&*%($%&('+%/,($'%E%%$&$($'E%#(%$$E$F$F%'$'#'$&$'$(%$$E$F$F#'D$$(%'%%%+%%$(%'%$$2(',&,-'*'0).+)1&'('-,)'&*(*)(*/&/('/),))/&')-&'('-%1','*'''-'($E$$%+$($/+-'-',+-'-%E%/(-$&%$%'$$#&$%$-%*$E$+$F$&$$#'$($(%'%$$5+-.)+0%5)+%($E$)%1%%%$&,'(&4&*''+H'(&*-(-L-J-'-M-(&O*H&/2F2((%*(***G*M*(&W,K&+.H.-&1'/3F3(&O2(.I4('H,(().H.-.H(I.(&(+(+,+(&.$FD($$#(D(D'%$$($ED($'%&%($F$6,($$$FE'D(&&D&$)('+&'.#+$%$E$%$$$+$/%%$$%)+(+-+(%&%(&*-%$F%$C'$E$&$F#(D%$(%%%%'%$(%'%$$$%/+-*0$%$%$3)'-&-,(*(0*.,)2&(((&+(+))*0&0((/*,*)0&().&(($&%-$-$&%$$-#)%%$($($$%'%'%&%$$E$0(,(-(*$'$-$F$&%')/))/(+)1()($F$&$%&&)(%)+(+-+(&(%$%$&(+(&&C($'$'%%$%%$$(%'%$$E$+&%%K&)$'(((,(($F$+$F%'C)%%''$'&&D'%$$($ED($'$*)',&(.%&('$'%E$)*&*,%,%.%&((%(%,%/(-%%'&$'$F$(D&#($&$%$'($$%%'&$'*+'+,+(&-$E$F$F$(#($'$E$F$F#F$$$F$F#'$&$&D($'%$$E$F$F$&#'$($(%$$&$0%%$%$&$FC)$($$%D%$E&E&%$D'$$%DD($)&%%&$'&%E$$%&&&$&(&$%$&$&%&&)%*$*$*$*$*$*$*$&%(%*$&&'$&'$'%E$$%$%'%$%%%%%')%D'$F%$%&(%D(D&$*%&#'$*'*'('&*%%'&&)%$&''$'%$$'$()$%(%&%'%%&$&'$E$('&'%&''''(&('&&/.%&(&&&($($.()(+0'0'0(&%%&'$&%%&$E&G%%$F%$&&%'%&'$'$'$&$'$'$'$'$&%'$'$'$&$'$'$'$'$'$'$&&&%'$'$'$&$'$'$'$'$&(&'&(&%'$'$'$&$'$'$'$'$'$'$$($'E'$F%&%%'$%%'$''$&'%%%'$'$($#)%$&&&(&&'%&&&D%&&%$'&&E'%&%&(%$&D'%(E%'($E$&%&('%$$%&$&$'%'..()%*$*&*'*'&$&(&&&'$'(&$'($)$%&($&$'%'))&%%'&&&%E&&F$'%$'%&$F%%'$&$'$$'$))$%&&%%')$%$&(&&'%&&&%&D%')$&+*'(&((F&&.-(%&%&$*%&$(#'$&$(%'%%%%'$$)%&$(%$$$%(&%%(D%%&%($(%D$''$$&'&*''$%$%(%&%$F&)*&&$&$(&&$(%E%$&%(&&(&'&)%/%*'-'..($*%'&&$F&$%%%'$'%%'$$'%&$)$&%)#(%%D(%'$(%%G$%'%$$&$$$'%D$$E'%$&&$$%)%$%$&&$'%&(&($%%'%($$%%%$'%E$&'%%&%%'&'$$(&'%&&**'%'&&&%(%%)$'%&$&%&%%$%E$D&%%$&%&%,&,#0$%$($(%&&&%D$'$G$&%&%&$&$F%'&$'$$*D(($H$($($($'%($G%($($'%'%($'%&%%&$F#%%$$(%&($%$$($'%$$&$$%$%$&$&(%$&%&&)$*$&D'%$E$$%$$'$&$$%$%$%$$%%%''%$&$'$%&$F$'$&%%'$'$D$%%&%%&%'%(%*'%&&&)((&'&&$K%E#'$(%%%'%'&$'&'$$&$'$()&%'%'$E$*&($'%'%.'-%E%'$F%'%'$(%'C)$$E&%$$&E&$%%DD($$%'&%%'%&$'$'&%''''&%%%%&$$%'%&(&%'%$&&&(''&(&'$&%&%E%%$'D($F%%'$'&'$($'$$$%'$'E%#(%$$E$'$F$F%'$'#(($$(%$$E$($&$&$F$F#(%%%'$'$$%$$&$(%)%'%'%%'$'%%$E&%%'$(%'%'%'%'%'&'%%$&&&$'D$'%&%'($&%'&)$$(%'&%%%%$$&%&($%(&(%%$$%*,''..%'-'-1$,+,-'-%$%$&$&(%$&%&&)$*$&D'%&*'&'()''&'&$(%'%D$$%$$''$($%&$&$$%&%)%'%&$(%')'$%%%''%$&$'$%&$'&%%&%.+-')'-%.,(%&&D&&%(%'&&%$&'&$$&'%$'%)%&($%$%&$(%E%$%%'$'$%%&%($%'D$%%&%%&%'%'%'%(%'&$'$'$$*&'$K%E#(D&%%&$'&%$&&)')')%%'$(%$$'$/$E$%D'%$&&&&F&%&($($)$$&%%$($(%E$$$F%'$$%)%&#F%D&D$,(-%D%D&D$-$(%'$'%'%E%$&D&E&%&'%&(%*$D&%F(D$&&&%'%&(F%%%$$'$$%&%''$(%%F%'%'&E%')$$E$E%$&$'D'H&D%&%$&$$'%&%&$$%$&$%$$&$'%D%&%%%$&*(-&$'D'H&D'$%&%$&%($$&$FE$&%(D(F(%)$)$&%(%)$)$$&'('E'D%(%$&&&D'$(E$'%&(D(D%,%&($$%&&&D&D%*)+%%'$($%&%&%((%%%'D'$'F*%,D&%(E&$'D'$'F*%,D$&E'%%%.0%,(1%$$%$&&&%$(%'%E%'%E&D%(%'&D&D'F%'&G%F$'%''$(%%'#%D(%%$&G$%$$'%'%%%%%'$'$'%D$&E'%$$'%$$&$'%&&'%&%$$'%&%(&$&&$F$&%&%&$$%&%$&%(%F$F$%'%%%(%$$&E'%%D(&&)%D&$'#&F$''&&'$&$$%$(&&&&&$&'$E$%&$%'%&$$%*%$$()$'%%%'''$'&'%($'$G%'&'&$$$*%EE&$$%$%%%&%$&$')'*'%'*(&(&'&%&($%%&%&&%%&(''''&$'%%&%'$F%$$(#F$&$F$($F$-'&%&(%E%#(%%%'$'$&$F&&%&%)%%'$'$'%E&%%'%'$(%'$'%'%'%'%'&'%'$%'&%('$'%&%'($&%'&)$$(%'&%%%%$$&%(%&($%%$&'&'''$%%E$$(%'%D$''$($%$&$$,-'(./%(-,+(.(-(-%%%-$'%&%$$()'$'$'&%%&%&&D&&%($&'%%)$'$(%E%$%%&%($$(%'%%'$'$''$)$$#)$'$$%$%%&&%&%$&&%&%%&%&&%)%&%$$&'$'$$'%''$(%E%%%%'%)'$%%$E&&$'%'&$%)(+E$$'($($%$&&&$'$&$'$&$'$&%&'&'$'$/&&%)%%&%%$&$'D$(%$&$'%%E$()&&$$'(D&%(D%&($(&+%'$($(&+%%$&&($&$$'$F%'%'%'$&'$%0+&&%$%&$&&&$'&&'&%'$&'&'&&)%+$)&,$'%'%($%%')'*'%'*(&(&'&%$%%%$F$F$F$&$&&'&&$'&&'(%&'&'&%'$&'&&)%+$)&,$'%'%($$'%''$(%%'D'#)%$$&$(%'%$$&$($E$(('&%(&($%,(&&&%&&&E&$'E&($)%($%%$&%$&&&&&D'&%%$($'%)+'+'/%+$+(0%&&&$&(&'&%&'%)$F&$%&%'$'%1*-#'$&D(%%$'&&D'%$$'%'%&$(%DD($''$%&$()%&&%&$'E$$'%E$)%,%.,(%&%%'$'&%+$()%&&%&%&$F$'%'%%'$$'E%$)#'$&'$$'$(%+&(&*&&'$'(&$'%&('K/D(J/D&('..($%$'$%&&&%%'%'&$$E$'$G'D$F$'$'$F%G(D&F(D$)#($(&%($%'$E$F$$$$%'$F#'%&%%$'$E$'%&$$$'%&$&$&$'%E&&%'$'%&$F%'$(%&$&$(C)&$$'%$D%$E$&$F$F$&E%#)$(%$$&$(%%$E$&$)$F$F$%%%0@0000H8H40H000047P00P@001000@0B0HP@:H9T8P000LB8d@800@I0<110000QQ8400P10030005940@410020000Q02000@0200000@P0101@8000440400000000808000000000@00000000P`0000000040400@0004<000000000008000030000000000P020T400020@0@00000000000000000000000000P0000000400400000400220080000100000000000000000P000000000000P000000@00402000000000@00000000000000000000040000000000000", "Æ&ÁĂÂА𝔄ÀΑĀ⩓Ą𝔸⁡Å𝒜≔ÃÄ∖⫧⌆Б∵ℬΒ𝔅𝔹˘ℬ≎Ч©Ć⋒ⅅℭČÇĈ∰Ċ¸·ℭΧ⊙⊖⊕⊗∲”’∷⩴≡∯∮ℂ∐∳⨯𝒞⋓≍ⅅ⤑ЂЅЏ‡↡⫤ĎД∇Δ𝔇´˙˝`˜⋄ⅆ𝔻¨⃜≐∯¨⇓⇐⇔⫤⟸⟺⟹⇒⊨⇑⇕∥↓⤓⇵̑⥐⥞↽⥖⥟⇁⥗⊤↧⇓𝒟ĐŊÐÉĚÊЭĖ𝔈È∈Ē◻▫Ę𝔼Ε⩵≂⇌ℰ⩳ΗË∃ⅇФ𝔉◼▪𝔽∀ℱℱЃ>ΓϜĞĢĜГĠ𝔊⋙𝔾≥⋛≧⪢≷⩾≳𝒢≫Ъˇ^Ĥℌℋℍ─ℋĦ≎≏ЕĲЁÍÎИİℑÌℑĪⅈ⇒∬∫⋂⁣⁢Į𝕀ΙℐĨІÏĴЙ𝔍𝕁𝒥ЈЄХЌΚĶК𝔎𝕂𝒦Љ<ĹΛ⟪ℒ↞ĽĻЛ⟨←⇤⇆⌈⟦⥡⇃⥙⌊↔⥎⊣↤⥚⊲⧏⊴⥑⥠↿⥘↼⥒⇐⇔⋚≦≶⪡⩽≲𝔏⋘⇚Ŀ⟵⟷⟶⟸⟺⟹𝕃↙↘ℒ↰Ł≪⤅М ℳ𝔐∓𝕄ℳΜЊŃŇŅН​​​​≫≪\n𝔑⁠\xA0ℕ⫬≢≭∦∉≠≂̸∄≯≱≧̸≫̸≹⩾̸≵≎̸≏̸⋪⧏̸⋬≮≰≸≪̸⩽̸≴⪢̸⪡̸⊀⪯̸⋠∌⋫⧐̸⋭⊏̸⋢⊐̸⋣⊂⃒⊈⊁⪰̸⋡≿̸⊃⃒⊉≁≄≇≉∤𝒩ÑΝŒÓÔОŐ𝔒ÒŌΩΟ𝕆“‘⩔𝒪ØÕ⨷Ö‾⏞⎴⏜∂П𝔓ΦΠ±ℌℙ⪻≺⪯≼≾″∏∷∝𝒫Ψ\"𝔔ℚ𝒬⤐®Ŕ⟫↠⤖ŘŖРℜ∋⇋⥯ℜΡ⟩→⇥⇄⌉⟧⥝⇂⥕⌋⊢↦⥛⊳⧐⊵⥏⥜↾⥔⇀⥓⇒ℝ⥰⇛ℛ↱⧴ЩШЬŚ⪼ŠŞŜС𝔖↓←→↑Σ∘𝕊√□⊓⊏⊑⊐⊒⊔𝒮⋆⋐⋐⊆≻⪰≽≿∋∑⋑⊃⊇⋑Þ™ЋЦ	ΤŤŢТ𝔗∴Θ   ∼≃≅≈𝕋⃛𝒯ŦÚ↟⥉ЎŬÛУŰ𝔘ÙŪ_⏟⎵⏝⋃⊎Ų𝕌↑⤒⇅↕⥮⊥↥⇑⇕↖↗ϒΥŮ𝒰ŨÜ⊫⫫В⊩⫦⋁‖‖∣|❘≀ 𝔙𝕍𝒱⊪Ŵ⋀𝔚𝕎𝒲𝔛Ξ𝕏𝒳ЯЇЮÝŶЫ𝔜𝕐𝒴ŸЖŹŽЗŻ​Ζℨℤ𝒵áă∾∾̳∿â´аæ⁡𝔞àℵℵαā⨿&∧⩕⩜⩘⩚∠⦤∠∡⦨⦩⦪⦫⦬⦭⦮⦯∟⊾⦝∢Å⍼ą𝕒≈⩰⩯≊≋'≈≊å𝒶*≈≍ãä∳⨑⫭≌϶‵∽⋍⊽⌅⌅⎵⎶≌б„∵∵⦰϶ℬβℶ≬𝔟⋂◯⋃⨀⨁⨂⨆★▽△⨄⋁⋀⤍⧫▪▴▾◂▸␣▒░▓█=⃥≡⃥⌐𝕓⊥⊥⋈╗╔╖╓═╦╩╤╧╝╚╜╙║╬╣╠╫╢╟⧉╕╒┐┌─╥╨┬┴⊟⊞⊠╛╘┘└│╪╡╞┼┤├‵˘¦𝒷⁏∽⋍\\⧅⟈••≎⪮≏≏ć∩⩄⩉⩋⩇⩀∩︀⁁ˇ⩍čçĉ⩌⩐ċ¸⦲¢·𝔠ч✓✓χ○⧃ˆ≗↺↻®Ⓢ⊛⊚⊝≗⨐⫯⧂♣♣:≔≔,@∁∘∁ℂ≅⩭∮𝕔∐©℗↵✗𝒸⫏⫑⫐⫒⋯⤸⤵⋞⋟↶⤽∪⩈⩆⩊⊍⩅∪︀↷⤼⋞⋟⋎⋏¤↶↷⋎⋏∲∱⌭⇓⥥†ℸ↓‐⊣⤏˝ďдⅆ‡⇊⩷°δ⦱⥿𝔡⇃⇂⋄⋄♦♦¨ϝ⋲÷÷⋇⋇ђ⌞⌍$𝕕˙≐≑∸∔⊡⌆↓⇊⇃⇂⤐⌟⌌𝒹ѕ⧶đ⋱▿▾⇵⥯⦦џ⟿⩷≑é⩮ě≖ê≕эėⅇ≒𝔢⪚è⪖⪘⪙⏧ℓ⪕⪗ē∅∅∅   ŋ ę𝕖⋕⧣⩱εεϵ≖≕≂⪖⪕=≟≡⩸⧥≓⥱ℯ≐≂ηðë€!∃ℰⅇ≒ф♀ﬃﬀﬄ𝔣ﬁfj♭ﬂ▱ƒ𝕗∀⋔⫙⨍½⅓¼⅕⅙⅛⅔⅖¾⅗⅜⅘⅚⅝⅞⁄⌢𝒻≧⪌ǵγϝ⪆ğĝгġ≥⋛≥≧⩾⩾⪩⪀⪂⪄⋛︀⪔𝔤≫⋙ℷѓ≷⪒⪥⪤≩⪊⪊⪈⪈≩⋧𝕘`ℊ≳⪎⪐>⪧⩺⋗⦕⩼⪆⥸⋗⋛⪌≷≳≩︀≩︀⇔ ½ℋъ↔⥈↭ℏĥ♥♥…⊹𝔥⤥⤦⇿∻↩↪𝕙―𝒽ℏħ⁃‐í⁣îие¡⇔𝔦ìⅈ⨌∭⧜℩ĳīℑℐℑı⊷Ƶ∈℅∞⧝ı∫⊺ℤ⊺⨗⨼ёį𝕚ι⨼¿𝒾∈⋹⋵⋴⋳∈⁢ĩіïĵй𝔧ȷ𝕛𝒿јєκϰķк𝔨ĸхќ𝕜𝓀⇚⇐⤛⤎≦⪋⥢ĺ⦴ℒλ⟨⦑⟨⪅«←⇤⤟⤝↩↫⤹⥳↢⪫⤙⪭⪭︀⤌❲{[⦋⦏⦍ľļ⌈{л⤶“„⥧⥋↲≤←↢↽↼⇇↔⇆⇋↭⋋⋚≤≦⩽⩽⪨⩿⪁⪃⋚︀⪓⪅⋖⋚⪋≶≲⥼⌊𝔩≶⪑↽↼⥪▄љ≪⇇⌞⥫◺ŀ⎰⎰≨⪉⪉⪇⪇≨⋦⟬⇽⟦⟵⟷⟼⟶↫↬⦅𝕝⨭⨴∗_◊◊⧫(⦓⇆⌟⇋⥭‎⊿‹𝓁↰≲⪍⪏[‘‚ł<⪦⩹⋖⋋⋉⥶⩻⦖◃⊴◂⥊⥦≨︀≨︀∺¯♂✠✠↦↦↧↤↥▮⨩м—∡𝔪℧µ∣*⫰·−⊟∸⨪⫛…∓⊧𝕞∓𝓂∾μ⊸⊸⋙̸≫⃒≫̸⇍⇎⋘̸≪⃒≪̸⇏⊯⊮∇ń∠⃒≉⩰̸≋̸ŉ≉♮♮ℕ\xA0≎̸≏̸⩃ňņ≇⩭̸⩂н–≠⇗⤤↗↗≐̸≢⤨≂̸∄∄𝔫≧̸≱≱≧̸⩾̸⩾̸≵≯≯⇎↮⫲∋⋼⋺∋њ⇍≦̸↚‥≰↚↮≰≦̸⩽̸⩽̸≮≴≮⋪⋬∤𝕟¬∉⋹̸⋵̸∉⋷⋶∌∌⋾⋽∦∦⫽⃥∂̸⨔⊀⋠⪯̸⊀⪯̸⇏↛⤳̸↝̸↛⋫⋭⊁⋡⪰̸𝓃∤∦≁≄≄∤∦⋢⋣⊄⫅̸⊈⊂⃒⊈⫅̸⊁⪰̸⊅⫆̸⊉⊃⃒⊉⫆̸≹ñ≸⋪⋬⋫⋭ν#№ ⊭⤄≍⃒⊬≥⃒>⃒⧞⤂≤⃒<⃒⊴⃒⤃⊵⃒∼⃒⇖⤣↖↖⤧Ⓢó⊛⊚ôо⊝ő⨸⊙⦼œ⦿𝔬˛ò⧁⦵Ω∮↺⦾⦻‾⧀ōωο⦶⊖𝕠⦷⦹⊕∨↻⩝ℴℴªº⊶⩖⩗⩛ℴø⊘õ⊗⨶ö⌽∥¶∥⫳⫽∂п%.‰⊥‱𝔭φϕℳ☎π⋔ϖℏℎℏ+⨣⊞⨢∔⨥⩲±⨦⨧±⨕𝕡£≺⪳⪷≼⪯≺⪷≼⪯⪹⪵⋨≾′ℙ⪵⪹⋨∏⌮⌒⌓∝∝≾⊰𝓅ψ 𝔮⨌𝕢⁗𝓆ℍ⨖?≟\"⇛⇒⤜⤏⥤∽̱ŕ√⦳⟩⦒⦥⟩»→⥵⇥⤠⤳⤞↪↬⥅⥴↣↝⤚∶ℚ⤍❳}]⦌⦎⦐řŗ⌉}р⤷⥩””↳ℜℛℜℝ▭®⥽⌋𝔯⇁⇀⥬ρϱ→↣⇁⇀⇄⇌⇉↝⋌˚≓⇄⇌‏⎱⎱⫮⟭⇾⟧⦆𝕣⨮⨵)⦔⨒⇉›𝓇↱]’’⋌⋊▹⊵▸⧎⥨℞ś‚≻⪴⪸š≽⪰şŝ⪶⪺⋩⨓≿с⋅⊡⩦⇘⤥↘↘§;⤩∖∖✶𝔰⌢♯щш∣∥­σςς∼⩪≃≃⪞⪠⪝⪟≆⨤⥲←∖⨳⧤∣⌣⪪⪬⪬︀ь/⧄⌿𝕤♠♠∥⊓⊓︀⊔⊔︀⊏⊑⊏⊑⊐⊒⊐⊒□□▪▪→𝓈∖⌣⋆☆★ϵϕ¯⊂⫅⪽⊆⫃⫁⫋⊊⪿⥹⊂⊆⫅⊊⫋⫇⫕⫓≻⪸≽⪰⪺⪶⋩≿∑♪⊃¹²³⫆⪾⫘⊇⫄⟉⫗⥻⫂⫌⊋⫀⊃⊇⫆⊋⫌⫈⫔⫖⇙⤦↙↙⤪ß⌖τ⎴ťţт⃛⌕𝔱∴∴θϑϑ≈∼ ≈∼þ˜×⊠⨱⨰∭⤨⊤⌶⫱𝕥⫚⤩‴™▵▿◃⊴≜▹⊵◬≜⨺⨹⧍⨻⏢𝓉цћŧ≬↞↠⇑⥣ú↑ўŭûу⇅ű⥮⥾𝔲ù↿↾▀⌜⌜⌏◸ū¨ų𝕦↑↕↿↾⊎υϒυ⇈⌝⌝⌎ů◹𝓊⋰ũ▵▴⇈ü⦧⇕⫨⫩⊨⦜ϵϰ∅ϕϖ∝↕ϱς⊊︀⫋︀⊋︀⫌︀ϑ⊲⊳в⊢∨⊻≚⋮||𝔳⊲⊂⃒⊃⃒𝕧∝⊳𝓋⫋︀⊊︀⫌︀⊋︀⦚ŵ⩟∧≙℘𝔴𝕨℘≀≀𝓌⋂◯⋃▽𝔵⟺⟷ξ⟸⟵⟼⋻⨀𝕩⨁⨂⟹⟶𝓍⨆⨄△⋁⋀ýяŷы¥𝔶ї𝕪𝓎юÿźžзżℨζ𝔷ж⇝𝕫𝓏‍‌"];
/** Multiplier deriving the first candidate bucket from a key. */
var BUCKET_HASH_1 = 2654435761;
/** Multiplier deriving the second candidate bucket from a key. */
var BUCKET_HASH_2 = 2246822507;
/** Size of the (c0,c1) class table (10-bit index). */
var PAIR_TABLE_SIZE = 1024;
/**
* Map an alphanumeric char code to 6 bits (1..62); 0 = not alphanumeric.
* Used for the key's last-character field.
*/
var CHAR_REMAP = (() => {
	const remap = /* @__PURE__ */ new Uint8Array(128);
	for (let code = 48; code <= 57; code++) remap[code] = code - 47;
	for (let code = 65; code <= 90; code++) remap[code] = code - 54;
	for (let code = 97; code <= 122; code++) remap[code] = code - 60;
	return remap;
})();
/**
* The exact 32-bit key for a name occurring at `nameStart` with `length`
* chars. Covers the first two and last two characters plus the length;
* middle characters are verified separately against the names blob.
*
* The hot decoder inlines this computation; tests assert both stay in sync
* by looking every entity up through the public API.
* @param text Text containing the name.
* @param nameStart Index of the name's first character.
* @param length Length of the name.
*/
function exactKey(text, nameStart, length) {
	return text.charCodeAt(nameStart) << 25 | text.charCodeAt(nameStart + 1) << 18 | text.charCodeAt(nameStart + length - 2) << 11 | CHAR_REMAP[text.charCodeAt(nameStart + length - 1)] << 5 | length;
}
/**
* The 10-bit (c0,c1) class index used by the probe front end. The function
* was chosen by exhaustive search over load-free mixers for minimal
* candidate-set collisions on the real entity set.
* @param c0 First char code of the candidate name.
* @param c1 Second char code.
*/
function pairIndex(c0, c1) {
	return (c0 * 3 << 3 ^ c1) & 1023;
}
/**
* First candidate bucket for a key in a table of `buckets` buckets.
* @param key Exact key.
* @param buckets Bucket count.
*/
function bucketOne(key, buckets) {
	return (Math.imul(key, BUCKET_HASH_1) >>> 16) * buckets >>> 16;
}
/**
* Second candidate bucket for a key.
* @param key Exact key.
* @param buckets Bucket count.
*/
function bucketTwo(key, buckets) {
	return (Math.imul(key, BUCKET_HASH_2) >>> 16) * buckets >>> 16;
}
/**
* Build the lookup structures from a serialized dataset.
* @param packed Serialized decode data, see `decode-data-format.ts`.
*/
function initDecodeData(packed) {
	const [data, values] = packed;
	const nameCount = data.charCodeAt(0) - 48 << 6 | data.charCodeAt(1) - 48;
	const suffixesLength = data.charCodeAt(2) - 48 << 6 | data.charCodeAt(3) - 48;
	const buckets = data.charCodeAt(4) - 48 << 6 | data.charCodeAt(5) - 48;
	const metaStart = 6 + suffixesLength;
	const choicesStart = metaStart + 2 * nameCount;
	const slotCount = 2 * buckets;
	const keys = new Int32Array(slotCount);
	const slotMidOff = new Uint16Array(slotCount);
	const slotValue = new Uint16Array(slotCount);
	const lengthBits = new Uint32Array(PAIR_TABLE_SIZE);
	const middleOffsets = /* @__PURE__ */ new Map();
	const middles = [];
	let name = "";
	let suffixOffset = 6;
	let valueOffset = 0;
	for (let index = 0; index < nameCount; index++) {
		const meta0 = data.charCodeAt(metaStart + 2 * index) - 35;
		const meta1 = data.charCodeAt(metaStart + 2 * index + 1) - 35;
		const prefixLength = meta0 & 31;
		const length = prefixLength + (meta1 & 31);
		const valueLength = (meta1 >> 5) + 1;
		name = name.slice(0, prefixLength) + data.slice(suffixOffset, suffixOffset + length - prefixLength);
		suffixOffset += length - prefixLength;
		const key = exactKey(name, 0, length);
		let slot = 2 * ((data.charCodeAt(choicesStart + Math.floor(index / 6)) - 48 & 1 << index % 6) === 0 ? bucketOne : bucketTwo)(key, buckets);
		if (keys[slot] !== 0) slot += 1;
		keys[slot] = key;
		if (length > 4) {
			const middle = name.slice(2, length - 2);
			const existing = middleOffsets.get(middle);
			if (existing === void 0) {
				middleOffsets.set(middle, middles.length);
				slotMidOff[slot] = middles.length;
				for (let middleIndex = 0; middleIndex < middle.length; middleIndex += 2) middles.push(middle.charCodeAt(middleIndex) | middle.charCodeAt(middleIndex + 1) << 16);
			} else slotMidOff[slot] = existing;
		}
		const pair = pairIndex(name.charCodeAt(0), name.charCodeAt(1));
		lengthBits[pair] |= length <= 16 ? 1 << length - 2 : 32768;
		if ((meta0 & 32) !== 0) lengthBits[pair] |= 1 << length - 2 + 16;
		slotValue[slot] = valueOffset << 2 | valueLength - 1 | (meta0 & 32) >> 4;
		valueOffset += valueLength;
	}
	return {
		keys,
		buckets,
		slotMidOff,
		slotValue,
		values,
		lengthBits,
		middles: new Uint32Array(middles)
	};
}
// node_modules/entities/dist/decode.js
var CHAR_AMP = 38;
var CHAR_NUM = 35;
var CHAR_SEMI = 59;
var CHAR_EQUALS = 61;
var CHAR_ZERO = 48;
var CHAR_LOWER_A = 97;
var CHAR_LOWER_X = 120;
var CHAR_UPPER_A = 65;
/** Bit that needs to be set to convert an upper case ASCII character to lower case */
var TO_LOWER_BIT = 32;
/**
* Unsigned subtraction trick: (code - lo) >>> 0 wraps negatives to large
* values, so a single `<=` covers the entire [lo..hi] range check.
* @param code Code point to check.
*/
function isNumber(code) {
	return code - CHAR_ZERO >>> 0 <= 9;
}
function isAlphaNumeric(code) {
	return isNumber(code) || (code | TO_LOWER_BIT) - CHAR_LOWER_A >>> 0 <= 25;
}
/**
* Checks if the given character is a valid end character for an entity in an attribute.
*
* Attribute values that aren't terminated properly aren't parsed, and shouldn't lead to a parser error.
* See the example in https://html.spec.whatwg.org/multipage/parsing.html#named-character-reference-state
* @param code Code point to check.
*/
function isEntityInAttributeInvalidEnd(code) {
	return code === CHAR_EQUALS || isAlphaNumeric(code);
}
/**
* Decoding mode for named entities.
*/
var DecodingMode;
(function(DecodingMode) {
	/** Entities in text nodes that can end with any character. */
	DecodingMode[DecodingMode["Legacy"] = 0] = "Legacy";
	/** Only allow entities terminated with a semicolon. */
	DecodingMode[DecodingMode["Strict"] = 1] = "Strict";
	/** Entities in attributes have limitations on ending characters. */
	DecodingMode[DecodingMode["Attribute"] = 2] = "Attribute";
})(DecodingMode || (DecodingMode = {}));
/** Decode data for HTML entities. */
var htmlDecode = /* #__PURE__ */ initDecodeData(htmlDecodeData);
var htmlKeys = /* #__PURE__ */ (() => htmlDecode.keys)();
var htmlBuckets = /* #__PURE__ */ (() => htmlDecode.buckets)();
var htmlSlotMidOff = /* #__PURE__ */ (() => htmlDecode.slotMidOff)();
var htmlLengthBits = /* #__PURE__ */ (() => htmlDecode.lengthBits)();
var htmlMiddles = /* #__PURE__ */ (() => htmlDecode.middles)();
/** Hoisted for the specialized HTML cores; see `emitHtmlValue`. */
var htmlSlotValue = /* #__PURE__ */ (() => htmlDecode.slotValue)();
var htmlValues = /* #__PURE__ */ (() => htmlDecode.values)();
/**
* The replacement string for a packed `slotValue` entry. Most values need
* just one UTF-16 code unit.
* @param packed Replacement offset, legacy flag, and length from `htmlSlotValue`.
*/
function emitHtmlValue(packed) {
	const off = packed >> 2;
	return (packed & 1) === 0 ? htmlValues.charAt(off) : htmlValues.slice(off, off + (packed & 1) + 1);
}
/**
* Find the slot matching `text[start..start+length)`, or -1. A match proves
* every character of the span (exact key + middle comparison).
* @param text Input text.
* @param start Start of the span in `text`.
* @param length Length of the span.
*/
function findSlotHtml(text, start, length) {
	const c0 = text.charCodeAt(start);
	const c1 = text.charCodeAt(start + 1);
	const c2 = text.charCodeAt(start + length - 2);
	const c3 = text.charCodeAt(start + length - 1);
	if ((c0 | c1 | c2 | c3) > 127) return -1;
	const key = c0 << 25 | c1 << 18 | c2 << 11 | CHAR_REMAP[c3] << 5 | length;
	let slot = 2 * ((Math.imul(key, BUCKET_HASH_1) >>> 16) * htmlBuckets >>> 16);
	for (let attempt = 0;; attempt++) {
		if (htmlKeys[slot] === key && (length <= 4 || isMidMatchHtml(slot, text, start, length))) return slot;
		if (htmlKeys[slot + 1] === key && (length <= 4 || isMidMatchHtml(slot + 1, text, start, length))) return slot + 1;
		if (attempt === 1) return -1;
		slot = 2 * ((Math.imul(key, BUCKET_HASH_2) >>> 16) * htmlBuckets >>> 16);
	}
}
/**
* Compare the middle characters (positions 2..length-3) of the candidate at
* `slot` against the input. The key already proves the outer characters and
* the length. Names of length at most four are accepted by the caller.
* @param slot Slot of the candidate.
* @param text Input text.
* @param start Start of the span in `text`.
* @param length Length of the span.
*/
function isMidMatchHtml(slot, text, start, length) {
	let wordIndex = htmlSlotMidOff[slot];
	let index = start + 2;
	const end = start + length - 2;
	while (index + 1 < end) {
		if ((text.charCodeAt(index) | text.charCodeAt(index + 1) << 16) !== htmlMiddles[wordIndex++]) return false;
		index += 2;
	}
	return index === end || text.charCodeAt(index) === (htmlMiddles[wordIndex] & 65535);
}
/**
* `parseNumericEntity` packs its two results into one integer:
* `(consumed << CONSUMED_SHIFT) | codePoint`. The code point occupies the low
* 21 bits (max 0x110000, clamped before packing); `consumed` takes the upper
* 11 bits and is read back with `>>> CONSUMED_SHIFT`, so the sign bit set by a
* large `consumed` is harmless. The maximum consumed field is reserved for
* long references, whose full length is stored in `longNumericConsumed`.
* A zero return means "no numeric entity".
*/
var NUMERIC_CONSUMED_SHIFT = 21;
var NUMERIC_CODE_POINT_MASK = 2097151;
var NUMERIC_CONSUMED_OVERFLOW = 2047;
/** Full length, including `&`, when the packed consumed field overflows. */
var longNumericConsumed = 0;
/**
* Recover the consumed count before the next numeric parse can overwrite
* `longNumericConsumed`. This avoids allocating a tuple for each reference.
* @param packed Packed result of `parseNumericEntity`.
*/
function unpackConsumed(packed) {
	const consumed = packed >>> NUMERIC_CONSUMED_SHIFT;
	return consumed === NUMERIC_CONSUMED_OVERFLOW ? longNumericConsumed : consumed;
}
/** ASCII digit values; 0xff marks characters outside the hexadecimal range. */
var numericDigits = /* #__PURE__ */ (() => {
	const digits = (/* @__PURE__ */ new Uint8Array(128)).fill(255);
	for (let digit = 0; digit < 10; digit++) digits[CHAR_ZERO + digit] = digit;
	for (let digit = 0; digit < 6; digit++) {
		digits[CHAR_UPPER_A + digit] = digit + 10;
		digits[CHAR_LOWER_A + digit] = digit + 10;
	}
	return digits;
})();
/**
* Parse a numeric entity starting right after the `#`. In legacy mode the
* terminating semicolon is optional. Returns the number of characters
* consumed (counting the `&` and `#`) packed with the code point (see
* the packing constants above), or 0 if there is no valid numeric entity at this
* position.
* @param input Input string.
* @param offset Index right after the `#`.
* @param isStrict Whether a terminating semicolon is required.
*/
function parseNumericEntity(input, offset, isStrict) {
	const inputLength = input.length;
	let index = offset;
	let codePoint = 0;
	let digitsStart;
	if ((input.charCodeAt(index) | TO_LOWER_BIT) === CHAR_LOWER_X) {
		index += 1;
		digitsStart = index;
		while (index < inputLength) {
			const char = input.charCodeAt(index);
			if (char >= 128) break;
			const digit = numericDigits[char];
			if (digit <= 15) {
				codePoint = codePoint * 16 + digit;
				index++;
			} else break;
		}
	} else {
		digitsStart = index;
		while (index < inputLength) {
			const char = input.charCodeAt(index);
			if (char >= 128) break;
			const digit = numericDigits[char];
			if (digit <= 9) {
				codePoint = codePoint * 10 + digit;
				index++;
			} else break;
		}
	}
	if (index === digitsStart) return 0;
	if (codePoint > 1114111) codePoint = 1114112;
	let consumed = index - offset + 2;
	if (index < inputLength && input.charCodeAt(index) === CHAR_SEMI) consumed += 1;
	else if (isStrict) return 0;
	if (consumed >= NUMERIC_CONSUMED_OVERFLOW) {
		longNumericConsumed = consumed;
		consumed = NUMERIC_CONSUMED_OVERFLOW;
	}
	return consumed << NUMERIC_CONSUMED_SHIFT | codePoint;
}
/**
* Find the longest legacy (semicolon-less) match for the name starting at
* `start`, using the per-class legacy length bits. Returns
* `slot << 3 | matchLength`, or -1 if there is no match. Only called after
* the exact probes failed (the miss path).
* @param input Input text.
* @param start Start of the name.
* @param maxLength Number of available run characters.
*/
function findLegacySlot(input, start, maxLength) {
	let legacy = htmlLengthBits[pairIndex(input.charCodeAt(start), input.charCodeAt(start + 1))] >>> 16 & 31;
	while (legacy !== 0) {
		const top = 31 - Math.clz32(legacy);
		legacy ^= 1 << top;
		if (top + 2 > maxLength) continue;
		const slot = findSlotHtml(input, start, top + 2);
		if (slot >= 0 && (htmlSlotValue[slot] & 2) !== 0) return slot << 3 | top + 2;
	}
	return -1;
}
/**
* Match a class containing long names without probing all its shorter lengths.
* The 32-character window bounds the scan even for invalid or unterminated runs.
* Returns `(slot << 6) | consumed`, excluding the `&`, or -1 on a miss.
* @param input Input containing the candidate name.
* @param start Start of the name.
* @param mode Decoding mode, including the rules for legacy matches.
*/
function findLongClassMatch(input, start, mode) {
	const length = input.slice(start, start + 32).indexOf(";");
	if (length - 2 >>> 0 <= 29) {
		const slot = findSlotHtml(input, start, length);
		if (slot >= 0) return slot << 6 | length + 1;
	}
	if (mode !== DecodingMode.Strict) {
		const packed = findLegacySlot(input, start, Math.min(31, input.length - start));
		if (packed >= 0) {
			const length = packed & 7;
			if (mode !== DecodingMode.Attribute || start + length >= input.length || !isEntityInAttributeInvalidEnd(input.charCodeAt(start + length))) return packed >> 3 << 6 | length;
		}
	}
	return -1;
}
/**
* The next `&` to resume from after emitting a replacement, given the index
* just past it. A leaf the decoders call after every emit: the common
* adjacent-entity case (`&amp;&lt;`) skips the `indexOf` C++ call.
* @param input Input text.
* @param last Index just past the entity that was emitted.
*/
function nextOffset(input, last) {
	if (last >= input.length) return -1;
	return input.charCodeAt(last) === CHAR_AMP ? last : input.indexOf("&", last);
}
/**
* Synchronous HTML decoder, shared by all three decoding modes.
* @param input String to decode.
* @param mode Decoding mode for named entities.
*/
function decodeHtmlText(input, mode) {
	const isLegacyAllowed = mode !== DecodingMode.Strict;
	let offset = input.indexOf("&");
	if (offset < 0) return input;
	const inputLength = input.length;
	let result = "";
	let last = 0;
	do {
		const start = offset + 1;
		if (start + 1 >= inputLength) break;
		const c0 = input.charCodeAt(start);
		if (c0 === CHAR_AMP) {
			offset = start;
			continue;
		}
		if (c0 === CHAR_NUM) {
			const packed = parseNumericEntity(input, start + 1, !isLegacyAllowed);
			const consumed = unpackConsumed(packed);
			if (consumed === 0) offset = input.indexOf("&", start);
			else {
				if (last !== offset) result += input.slice(last, offset);
				result += codePointToString(packed & NUMERIC_CODE_POINT_MASK);
				last = offset + consumed;
				offset = nextOffset(input, last);
			}
			continue;
		}
		const bits = htmlLengthBits[pairIndex(c0, input.charCodeAt(start + 1))];
		if ((bits & 32768) !== 0) {
			const packed = findLongClassMatch(input, start, mode);
			if (packed >= 0) {
				if (last !== offset) result += input.slice(last, offset);
				result += emitHtmlValue(htmlSlotValue[packed >> 6]);
				last = start + (packed & 63);
				offset = nextOffset(input, last);
			} else offset = input.indexOf("&", start);
			continue;
		}
		let probed = bits & 32767;
		let matched = -1;
		while (probed !== 0) {
			const low = probed & -probed;
			probed ^= low;
			const length = 33 - Math.clz32(low);
			const end = start + length;
			if (end > inputLength) break;
			const isTerminated = end < inputLength && input.charCodeAt(end) === CHAR_SEMI;
			if (!(isTerminated || isLegacyAllowed && (bits >>> length + 14 & 1) !== 0)) continue;
			const slot = findSlotHtml(input, start, length);
			if (slot < 0) continue;
			if (isTerminated) {
				matched = slot << 6 | 32 | length + 1;
				break;
			}
			if ((htmlSlotValue[slot] & 2) !== 0) matched = slot << 6 | length;
		}
		if (matched >= 0) {
			const length = matched & 31;
			if ((matched & 32) !== 0 || mode !== DecodingMode.Attribute || start + length >= inputLength || !isEntityInAttributeInvalidEnd(input.charCodeAt(start + length))) {
				if (last !== offset) result += input.slice(last, offset);
				result += emitHtmlValue(htmlSlotValue[matched >> 6]);
				last = start + length;
				offset = nextOffset(input, last);
				continue;
			}
		}
		offset = input.indexOf("&", start + 1);
	} while (offset >= 0);
	return result + input.slice(last);
}
/**
* Decodes an HTML string.
* @param htmlString The string to decode.
* @param mode The decoding mode.
* @returns The decoded string.
*/
function decodeHTML(htmlString, mode = DecodingMode.Legacy) {
	return decodeHtmlText(htmlString, mode);
}
// src/announcements.ts
var AnnouncementError = class extends Error {
	kind;
	constructor(message, kind) {
		super(message);
		this.name = "AnnouncementError";
		this.kind = kind;
	}
};
async function fetchAnnouncements(game, options) {
	const label = `${game.name}公告`;
	const data = await fetchAnnouncementData(buildAnnouncementUrl(game), label, options);
	if (game.key === "genshin" || game.key === "zzz") assertListStructure(data, "list", label);
	if (game.key === "hsr" || game.key === "zzz") assertListStructure(data, "pic_list", label);
	const entries = [];
	let skipped = 0;
	if (game.key !== "hsr") for (const group of data.list) {
		const groupRecord = asRecord(group);
		const list = groupRecord && Array.isArray(groupRecord.list) ? groupRecord.list : [];
		for (const item of list) {
			const title = readTitle(item);
			if (title === void 0) continue;
			const entry = readEntry(item, "list", title);
			if (entry) entries.push(entry);
			else skipped++;
		}
	}
	if (game.key !== "genshin") for (const group of data.pic_list) {
		const groupRecord = asRecord(group);
		const typeList = groupRecord && Array.isArray(groupRecord.type_list) ? groupRecord.type_list : [];
		for (const type of typeList) {
			const typeRecord = asRecord(type);
			const list = typeRecord && Array.isArray(typeRecord.list) ? typeRecord.list : [];
			for (const item of list) {
				const title = readTitle(item);
				if (title === void 0) continue;
				const entry = readEntry(item, "pic", title);
				if (entry) entries.push(entry);
				else skipped++;
			}
		}
	}
	if (skipped > 0) options.logger.warn(`${label}中有 ${skipped} 条条目缺少必要字段，已跳过。`);
	return entries;
}
/** 抓取全部公告正文，返回每条公告的 Markdown 和图片地址。 */
async function fetchAnnouncementContents(game, options) {
	const label = `${game.name}公告正文`;
	const data = await fetchAnnouncementData(buildContentUrl(game), label, options);
	const keys = ["list", "pic_list"].filter((key) => key in data);
	if (keys.length === 0) throw new AnnouncementError(`${label}接口返回的数据结构不完整：缺少 data.list 和 data.pic_list。`, "structure");
	const contents = [];
	for (const key of keys) {
		if (!Array.isArray(data[key])) throw new AnnouncementError(`${label}接口返回的数据结构不正确：data.${key} 不是数组。`, "structure");
		for (const item of data[key]) {
			const record = asRecord(item);
			if (!record) continue;
			const annId = readAnnId(record.ann_id);
			if (annId === void 0) continue;
			const { text, images } = htmlToMarkdown(typeof record.content === "string" ? record.content : "");
			if (text.length === 0 && images.length === 0) continue;
			contents.push({
				annId,
				title: stripHtml(typeof record.title === "string" ? record.title : ""),
				text,
				images
			});
		}
	}
	return contents;
}
async function fetchAnnouncementData(url, label, options) {
	const response = await requestWithTimeout(url, label, options);
	if (!response.ok) throw new AnnouncementError(`${label}请求失败：HTTP ${response.status}。`, "http");
	let payload;
	try {
		payload = JSON.parse(response.text);
	} catch {
		throw new AnnouncementError(`${label}接口返回的内容不是 JSON。`, "json");
	}
	const root = asRecord(payload);
	if (!root) throw new AnnouncementError(`${label}接口返回了无法识别的响应。`, "structure");
	if (!("retcode" in root)) throw new AnnouncementError(`${label}接口返回的数据结构不完整：缺少 retcode。`, "structure");
	if (root.retcode !== 0 && root.retcode !== "0") {
		const message = readMessage(root);
		const detail = message === void 0 ? "" : `，message=${truncate(message, 200)}`;
		throw new AnnouncementError(`${label}接口返回错误：retcode=${String(root.retcode)}${detail}。`, "retcode");
	}
	const data = asRecord(root.data);
	if (!data) throw new AnnouncementError(`${label}接口返回的数据结构不完整：缺少 data。`, "structure");
	return data;
}
function assertListStructure(data, key, label) {
	if (!(key in data)) throw new AnnouncementError(`${label}接口返回的数据结构不完整：缺少 data.${key}。`, "structure");
	if (!Array.isArray(data[key])) throw new AnnouncementError(`${label}接口返回的数据结构不正确：data.${key} 不是数组。`, "structure");
}
function readTitle(value) {
	const record = asRecord(value);
	if (!record) return;
	const title = stripHtml(typeof record.title === "string" ? record.title : "");
	return title.length > 0 ? title : void 0;
}
function readEntry(value, source, title) {
	const record = asRecord(value);
	if (!record) return;
	const annId = readAnnId(record.ann_id);
	if (annId === void 0) return;
	const startTime = typeof record.start_time === "string" ? record.start_time.trim() : "";
	const endTime = typeof record.end_time === "string" ? record.end_time.trim() : "";
	if (startTime.length === 0 || endTime.length === 0) return;
	return {
		annId,
		title,
		tagLabel: stripHtml(typeof record.tag_label === "string" ? record.tag_label : ""),
		startTime,
		endTime,
		source
	};
}
function readAnnId(value) {
	if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return value;
	if (typeof value === "string" && /^\d+$/.test(value.trim())) {
		const parsed = Number(value);
		if (Number.isSafeInteger(parsed) && parsed > 0) return parsed;
	}
}
async function requestWithTimeout(url, label, options) {
	const controller = new AbortController();
	const outer = options.signal;
	let timedOut = false;
	let outerAborted = false;
	const onOuterAbort = () => {
		outerAborted = true;
		controller.abort();
	};
	if (outer?.aborted) onOuterAbort();
	else outer?.addEventListener("abort", onOuterAbort, { once: true });
	const timer = setTimeout(() => {
		timedOut = true;
		controller.abort();
	}, options.requestTimeoutMs);
	try {
		const response = await fetch(url, {
			method: "GET",
			signal: controller.signal
		});
		const text = await response.text();
		return {
			ok: response.ok,
			status: response.status,
			text
		};
	} catch (error) {
		if (timedOut) throw new AnnouncementError(`${label}请求超时（${options.requestTimeoutMs} 毫秒）。`, "timeout");
		if (outerAborted || outer?.aborted) throw new AnnouncementError(`${label}请求已取消。`, "aborted");
		throw new AnnouncementError(`${label}请求失败：${describeNetworkError(error)}。`, "network");
	} finally {
		clearTimeout(timer);
		outer?.removeEventListener("abort", onOuterAbort);
	}
}
function describeNetworkError(error) {
	if (error instanceof Error) {
		const cause = error.cause;
		if (cause && typeof cause === "object" && "code" in cause) {
			const code = String(cause.code);
			if (code.length > 0) return `无法连接服务器（${error.message}，${code}）`;
		}
		return `无法连接服务器（${error.message}）`;
	}
	return `无法连接服务器（${String(error)}）`;
}
function readMessage(record) {
	for (const key of ["message", "msg"]) if (typeof record[key] === "string" && record[key].length > 0) return record[key];
}
function asRecord(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value) ? value : void 0;
}
function truncate(value, maxLength) {
	const singleLine = value.replace(/\s+/g, " ").trim();
	return singleLine.length > maxLength ? `${singleLine.slice(0, maxLength)}...` : singleLine;
}
/** 去掉 HTML 标签、解码 HTML 实体并合并空白。 */
function stripHtml(value) {
	return decodeHTML(value.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
}
/**
* 把公告正文的 HTML 转成 Markdown，并收集正文中的图片地址。
* 正文中有以 &lt;t …&gt; 形式转义的标签，先解码实体再交给转换器。
*/
function htmlToMarkdown(html) {
	const images = [];
	return {
		text: new NodeHtmlMarkdown({ bulletMarker: "-" }, { img: ({ node }) => {
			const src = node.getAttribute("src");
			if (typeof src === "string" && src.length > 0 && !src.startsWith("data:")) images.push(src);
			return { ignore: true };
		} }).translate(decodeHTML(html)).replace(/\u00a0/g, " ").trim(),
		images: [...new Set(images)]
	};
}
// src/filter.ts
var DAY_MS = 864e5;
90 * DAY_MS;
var GLOBAL_EXCLUDES = [
	"纪行",
	"城募",
	"无名勋礼",
	"千星",
	"幽境危战",
	"七圣召唤",
	"雅集",
	"寻遗",
	"新手",
	"回归",
	"常驻",
	"礼包",
	"周边",
	"开售",
	"上新",
	"上架",
	"签到",
	"问卷",
	"调研",
	"声明",
	"FAQ",
	"攻略征集",
	"激励计划",
	"网页活动",
	"微博",
	"小红书",
	"音乐",
	"听歌"
];
var GENSHIN_EXCLUDES = ["时限内完成", "上架"];
var HSR_EXCLUDES = [
	"网页",
	"回归",
	"专题",
	"展示页",
	"跃迁",
	"卡池",
	"商城",
	"上新",
	"赛季",
	"时装",
	"开场好礼",
	"更新说明",
	"差分宇宙",
	"货币战争",
	"群星之旅"
];
var ZZZ_PIC_EXCLUDES = [
	"频段",
	"商城",
	"剧情",
	"更新"
];
/**
* 按游戏规则、通用关键词和 90 天期限筛选公告，并按 ann_id 去掉同一游戏内的重复条目。
* 返回值保留公告中的先后顺序。
*/
function selectGameEvents(gameKey, entries, options) {
	const selected = [];
	const seen = /* @__PURE__ */ new Set();
	for (const rawEntry of entries) {
		const title = stripHtml(rawEntry.title);
		if (title.length === 0) continue;
		const entry = title === rawEntry.title ? rawEntry : {
			...rawEntry,
			title
		};
		if (!isGameCandidate(gameKey, entry)) continue;
		if (containsAny(title, GLOBAL_EXCLUDES)) continue;
		if (seen.has(entry.annId)) continue;
		const startMs = parseAnnouncementTime(entry.startTime, options.timezoneOffsetHours);
		const endMs = parseAnnouncementTime(entry.endTime, options.timezoneOffsetHours);
		if (startMs === void 0 || endMs === void 0 || endMs <= startMs) continue;
		if (endMs - startMs > 7776e6) continue;
		const name = normalizeEventName(entry.title);
		if (name.length === 0) continue;
		seen.add(entry.annId);
		selected.push({
			gameKey,
			game: GAME_NAMES[gameKey],
			name,
			title: entry.title,
			startAt: formatAnnouncementTime(startMs, options.timezoneOffsetHours),
			endAt: formatAnnouncementTime(endMs, options.timezoneOffsetHours),
			startMs,
			endMs,
			annId: entry.annId,
			source: entry.source
		});
	}
	return selected;
}
function isGameCandidate(gameKey, entry) {
	switch (gameKey) {
		case "genshin": return entry.source === "list" && entry.tagLabel.trim() === "活动" && entry.title.includes("活动") && !containsAny(entry.title, GENSHIN_EXCLUDES) && !isGenshinSystemUpdate(entry.title);
		case "hsr": return entry.source === "pic" && !containsAny(entry.title, HSR_EXCLUDES);
		case "zzz":
			if (entry.source === "list") return entry.tagLabel.trim() === "活动公告" && !entry.title.includes("城募");
			return entry.title.includes("活动说明") && !containsAny(entry.title, ZZZ_PIC_EXCLUDES);
	}
}
/** 匹配「…」：某系统更新 这类带冒号的系统更新公告。 */
function isGenshinSystemUpdate(title) {
	return /」\s*[：:][^」]*更新/u.test(title);
}
function containsAny(text, keywords) {
	const lower = text.toLowerCase();
	return keywords.some((keyword) => lower.includes(keyword.toLowerCase()));
}
/** 取标题中第一个 「…」 的内容，并去掉活动类后缀。 */
function normalizeEventName(title) {
	const text = stripHtml(title);
	if (text.length === 0) return "";
	const stripped = stripActivitySuffix(text);
	const cleaned = stripped.length > 0 ? stripped : text;
	const start = cleaned.indexOf("「");
	const end = start >= 0 ? cleaned.indexOf("」", start + 1) : -1;
	const candidate = end > start + 1 ? cleaned.slice(start + 1, end).trim() : cleaned;
	return candidate.length > 0 ? candidate : cleaned;
}
function stripActivitySuffix(value) {
	return value.replace(/\s*活动(?:说明)?\s*(?:[：:].*)?$/u, "").trim();
}
/** 把公告中的 YYYY-MM-DD HH:mm:ss 按指定时区解析成时间戳。 */
function parseAnnouncementTime(raw, timezoneOffsetHours) {
	const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/.exec(raw.trim());
	if (!match) return;
	const year = Number(match[1]);
	const month = Number(match[2]);
	const day = Number(match[3]);
	const hour = Number(match[4]);
	const minute = Number(match[5]);
	const second = Number(match[6]);
	if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) return;
	const offsetMs = timezoneOffsetHours * 60 * 6e4;
	const epochMs = Date.UTC(year, month - 1, day, hour, minute, second) - offsetMs;
	const check = new Date(epochMs + offsetMs);
	if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day || check.getUTCHours() !== hour || check.getUTCMinutes() !== minute || check.getUTCSeconds() !== second) return;
	return epochMs;
}
/** 把时间戳按指定时区格式化成 YYYY-MM-DD HH:mm:ss。 */
function formatAnnouncementTime(epochMs, timezoneOffsetHours) {
	const date = new Date(epochMs + timezoneOffsetHours * 60 * 6e4);
	return `${[
		date.getUTCFullYear(),
		pad2(date.getUTCMonth() + 1),
		pad2(date.getUTCDate())
	].join("-")} ${[
		date.getUTCHours(),
		date.getUTCMinutes(),
		date.getUTCSeconds()
	].map(pad2).join(":")}`;
}
function pad2(value) {
	return String(value).padStart(2, "0");
}
/** 距离结束的天数，向上取整；已经结束的活动返回负数。 */
function daysLeft(endMs, nowMs) {
	const diff = endMs - nowMs;
	if (diff <= 0) return -Math.max(1, Math.ceil(-diff / DAY_MS));
	return Math.ceil(diff / DAY_MS);
}
function eventStatus(event, nowMs) {
	if (event.endMs <= nowMs) return "ended";
	if (event.startMs > nowMs) return "upcoming";
	return "active";
}
/** 按 ann_id 去重，保留先出现的条目。 */
function dedupeByAnnId(events) {
	const seen = /* @__PURE__ */ new Set();
	const result = [];
	for (const event of events) {
		if (seen.has(event.annId)) continue;
		seen.add(event.annId);
		result.push(event);
	}
	return result;
}
var STATUS_ORDER = {
	active: 0,
	upcoming: 1,
	ended: 2
};
/** 按游戏、状态和结束时间排序；已结束的活动按结束时间倒序。 */
function sortEvents(events, nowMs) {
	return [...events].sort((left, right) => {
		const leftStatus = eventStatus(left, nowMs);
		const rightStatus = eventStatus(right, nowMs);
		if (leftStatus !== rightStatus) return STATUS_ORDER[leftStatus] - STATUS_ORDER[rightStatus];
		if (left.gameKey !== right.gameKey) return GAME_KEYS_ORDER[left.gameKey] - GAME_KEYS_ORDER[right.gameKey];
		if (leftStatus === "ended") return right.endMs - left.endMs;
		if (leftStatus === "upcoming") return left.startMs - right.startMs;
		return left.endMs - right.endMs;
	});
}
var GAME_KEYS_ORDER = {
	genshin: 0,
	hsr: 1,
	zzz: 2
};
/** 时区偏移的可读标签，例如 UTC+8。 */
function formatUtcOffset(timezoneOffsetHours) {
	return `UTC${timezoneOffsetHours >= 0 ? "+" : "-"}${Math.abs(timezoneOffsetHours)}`;
}
// src/logger.ts
var LOG_PREFIX = "hoyo-event";
function createLogger(prefix = LOG_PREFIX) {
	const write = (level, message, error) => {
		const suffix = error === void 0 ? "" : ` ${formatError(error)}`;
		process.stderr.write(`[${prefix}] ${level} ${message}${suffix}\n`);
	};
	return {
		info: (message) => write("info", message),
		warn: (message, error) => write("warn", message, error),
		error: (message, error) => write("error", message, error)
	};
}
function formatError(error) {
	if (error instanceof Error) return error.stack ?? error.message;
	return String(error);
}
// src/tools.ts
var listEventsInputSchema = z.object({
	game: z.enum(GAME_NAME_ORDER).optional().describe("只查看这款游戏的活动，可选 原神、崩铁、绝区零。省略时返回三款游戏的全部活动。"),
	includeUpcoming: z.boolean().default(false).describe("是否包含尚未开始的活动，默认 false。"),
	includeEnded: z.boolean().default(false).describe("是否包含已经结束的活动，默认 false。")
});
function registerEventTools(server, config, service) {
	server.registerTool("list_events", {
		title: "查看限时活动",
		description: "列出米哈游官方公告中当前可参与的限时玩法活动，覆盖原神、崩铁和绝区零。默认只返回已经开始且尚未结束的活动；includeUpcoming=true 时加入尚未开始的活动，includeEnded=true 时加入已结束的活动；game 可以只看一款游戏。返回 JSON 文本和 structuredContent，每个活动包含活动名、公告标题、起止时间、距结束天数、状态、公告 ID、正文 Markdown 和正文图片地址。时间按公告时区的本地时间输出。结果在进程内缓存，刷新失败时会回退到上次缓存。",
		inputSchema: listEventsInputSchema,
		annotations: {
			title: "查看限时活动",
			readOnlyHint: true,
			idempotentHint: true,
			openWorldHint: true
		}
	}, async (args) => {
		try {
			const result = await service.listEvents({
				game: args.game,
				includeUpcoming: args.includeUpcoming,
				includeEnded: args.includeEnded
			});
			if (result.events.length === 0 && result.failedGames.length === result.requestedGames.length) return toolError(formatAllFailed(result));
			const payload = buildPayload(result, config);
			return textResult(JSON.stringify(payload, null, 2), payload);
		} catch (error) {
			return toolError(`获取活动列表失败：${messageOf(error)}`);
		}
	});
}
function buildPayload(result, config) {
	const payload = {
		query: {
			game: result.query.game ?? null,
			includeUpcoming: result.query.includeUpcoming,
			includeEnded: result.query.includeEnded
		},
		total: result.events.length,
		counts: result.counts,
		updatedAt: result.updatedAt === null ? null : formatAnnouncementTime(result.updatedAt, config.timezoneOffsetHours),
		timezone: formatUtcOffset(config.timezoneOffsetHours),
		stale: result.stale,
		failedGames: result.failedGames,
		warnings: result.warnings
	};
	if (result.events.length === 0) payload.message = emptyResultMessage(result);
	payload.events = result.events.map(buildEvent);
	return payload;
}
function buildEvent(event) {
	return {
		game: event.game,
		name: event.name,
		title: event.title,
		startAt: event.startAt,
		endAt: event.endAt,
		daysLeft: event.daysLeft,
		status: event.status,
		annId: event.annId,
		source: event.source,
		content: event.content,
		images: event.images
	};
}
function emptyResultMessage(result) {
	const message = result.query.game ? `${result.query.game}当前没有符合条件的新活动。` : "三款游戏当前都没有符合条件的新活动。";
	const hint = emptyResultHint(result.query.includeUpcoming, result.query.includeEnded);
	return hint.length === 0 ? message : `${message}\n${hint}`;
}
function emptyResultHint(includeUpcoming, includeEnded) {
	const params = [];
	if (!includeUpcoming) params.push("includeUpcoming");
	if (!includeEnded) params.push("includeEnded");
	if (params.length === 0) return "公告接口没有返回可识别的限时玩法活动。";
	const missing = [];
	if (!includeUpcoming) missing.push("尚未开始的活动");
	if (!includeEnded) missing.push("已结束的活动");
	return `当前未包含${missing.join("和")}；可以将 ${params.join(" 或 ")} 设为 true 后重试。`;
}
function formatAllFailed(result) {
	const lines = ["无法获取活动数据。"];
	if (result.warnings.length > 0) for (const warning of result.warnings) lines.push(`- ${warning}`);
	else lines.push(`- ${result.requestedGames.join("、")}的公告接口都没有返回可用数据。`);
	lines.push("", "请检查网络连接或稍后重试。");
	return lines.join("\n");
}
function textResult(text, structuredContent) {
	return structuredContent === void 0 ? { content: [{
		type: "text",
		text
	}] } : {
		content: [{
			type: "text",
			text
		}],
		structuredContent
	};
}
function toolError(message) {
	return {
		content: [{
			type: "text",
			text: message
		}],
		isError: true
	};
}
function messageOf(error) {
	return error instanceof Error ? error.message : String(error);
}
// src/server.ts
var INSTRUCTIONS = [
	"本服务从米哈游官方公告接口抓取原神、崩铁、绝区零的限时玩法活动。",
	"list_events 默认只返回已经开始且尚未结束的活动；includeUpcoming 加入尚未开始的活动，includeEnded 加入已结束的活动，game 可以只看一款游戏。",
	"工具返回 JSON 文本和 structuredContent，每条活动包含公告正文 Markdown 和正文图片地址。",
	"活动时间按公告时区（默认 UTC+8）以 YYYY-MM-DD HH:mm:ss 输出，daysLeft 为距结束的天数，已结束为负数。",
	"结果在进程内缓存，公告接口刷新失败时会回退到上次缓存，并在 warnings 中说明。"
].join("\n");
function createMcpServer(config, service) {
	const server = new McpServer({
		name: SERVER_NAME,
		version: SERVER_VERSION
	}, {
		capabilities: { tools: {} },
		instructions: INSTRUCTIONS
	});
	registerEventTools(server, config, service);
	return server;
}
// src/service.ts
var EventService = class {
	config;
	logger;
	cache = /* @__PURE__ */ new Map();
	constructor(config, logger) {
		this.config = config;
		this.logger = logger;
	}
	async listEvents(query) {
		const requestedGames = query.game ? [query.game] : [...GAME_NAME_ORDER];
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), this.config.totalTimeoutMs);
		let outcomes;
		try {
			outcomes = await Promise.all(requestedGames.map((name) => this.resolveGame(name, controller.signal)));
		} finally {
			clearTimeout(timer);
		}
		const warnings = outcomes.flatMap((outcome) => outcome.warning ? [outcome.warning] : []);
		const failedGames = outcomes.filter((outcome) => !outcome.snapshot).map((outcome) => outcome.game.name);
		const snapshots = outcomes.map((outcome) => outcome.snapshot).filter((snapshot) => snapshot !== void 0);
		const now = Date.now();
		const events = sortEvents(dedupeByAnnId(snapshots.flatMap((snapshot) => snapshot.events)).filter((event) => {
			const status = eventStatus(event, now);
			if (status === "ended" && !query.includeEnded) return false;
			if (status === "upcoming" && !query.includeUpcoming) return false;
			return true;
		}), now).map((event) => ({
			...event,
			daysLeft: daysLeft(event.endMs, now),
			status: eventStatus(event, now)
		}));
		const counts = Object.fromEntries(GAME_NAME_ORDER.map((name) => [name, 0]));
		for (const event of events) counts[event.game]++;
		return {
			query,
			requestedGames,
			events,
			counts,
			updatedAt: snapshots.length === 0 ? null : Math.min(...snapshots.map((snapshot) => snapshot.fetchedAt)),
			stale: outcomes.some((outcome) => outcome.stale),
			failedGames,
			warnings
		};
	}
	async resolveGame(name, signal) {
		const game = this.config.games[GAME_NAME_TO_KEY[name]];
		const cached = this.cache.get(game.key);
		const now = Date.now();
		if (cached && cached.complete && now - cached.fetchedAt < this.config.cacheTtlMs) return {
			game,
			snapshot: cached,
			stale: false
		};
		try {
			const { snapshot, contentWarning } = await this.refreshGame(game, signal);
			this.cache.set(game.key, snapshot);
			return {
				game,
				snapshot,
				stale: false,
				warning: contentWarning
			};
		} catch (error) {
			const message = signal.aborted ? `整体请求超时（${this.config.totalTimeoutMs} 毫秒）` : errorMessage(error);
			if (cached) {
				const time = formatAnnouncementTime(cached.fetchedAt, this.config.timezoneOffsetHours);
				const warning = `${game.name}刷新失败：${message}；已使用 ${time} 的缓存数据，结果可能不是最新。`;
				this.logger.warn(warning);
				return {
					game,
					snapshot: cached,
					stale: true,
					warning
				};
			}
			const warning = `${game.name}刷新失败：${message}`;
			this.logger.warn(warning);
			return {
				game,
				stale: false,
				warning
			};
		}
	}
	async refreshGame(game, signal) {
		const options = {
			requestTimeoutMs: this.config.requestTimeoutMs,
			signal,
			logger: this.logger
		};
		const contentPromise = fetchAnnouncementContents(game, options).then((contents) => ({
			contents,
			error: void 0
		}), (error) => ({
			contents: [],
			error
		}));
		const entries = await fetchAnnouncements(game, options);
		const { contents, error } = await contentPromise;
		const events = selectGameEvents(game.key, entries, { timezoneOffsetHours: this.config.timezoneOffsetHours });
		const index = indexContents(contents);
		const stored = events.map((event) => {
			const content = index.get(contentKey(event.annId, event.title)) ?? index.get(annIdKey(event.annId));
			return {
				...event,
				content: content?.text ?? null,
				images: content?.images ?? []
			};
		});
		if (error !== void 0) {
			const warning = `${game.name}公告正文获取失败：${errorMessage(error)}；本次只返回标题和时间。`;
			this.logger.warn(warning);
			return {
				snapshot: {
					events: stored,
					fetchedAt: Date.now(),
					complete: false
				},
				contentWarning: warning
			};
		}
		return { snapshot: {
			events: stored,
			fetchedAt: Date.now(),
			complete: true
		} };
	}
};
function indexContents(contents) {
	const index = /* @__PURE__ */ new Map();
	for (const content of contents) {
		const key = contentKey(content.annId, content.title);
		if (!index.has(key)) index.set(key, content);
		const fallback = annIdKey(content.annId);
		if (!index.has(fallback)) index.set(fallback, content);
	}
	return index;
}
function contentKey(annId, title) {
	return `${annId}\u0000${title}`;
}
function annIdKey(annId) {
	return `id\u0000${annId}`;
}
function errorMessage(error) {
	return error instanceof Error ? error.message : String(error);
}
// src/index.ts
function main() {
	const logger = createLogger();
	let config;
	try {
		config = loadConfig();
	} catch (error) {
		if (error instanceof ConfigError) {
			logger.error(`配置错误：${error.message}`);
			process.exitCode = 1;
			return;
		}
		throw error;
	}
	const service = new EventService(config, logger);
	logger.info(`启动：时区 ${formatUtcOffset(config.timezoneOffsetHours)}，缓存 ${config.cacheTtlMs} 毫秒，单请求超时 ${config.requestTimeoutMs} 毫秒，总超时 ${config.totalTimeoutMs} 毫秒。`);
	const handle = serveStdio(() => createMcpServer(config, service), { onerror: (error) => logger.error("stdio 连接错误", error) });
	const shutdown = (reason) => {
		logger.info(`收到 ${reason}，正在关闭。`);
		handle.close().catch(() => void 0).finally(() => process.exit(0));
	};
	process.once("SIGINT", () => shutdown("SIGINT"));
	process.once("SIGTERM", () => shutdown("SIGTERM"));
}
try {
	main();
} catch (error) {
	createLogger().error("服务启动失败", error);
	process.exitCode = 1;
}

//# sourceMappingURL=index.js.map