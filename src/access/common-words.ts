/**
 * What people put in a password when they are asked for a long one, without accents and with four letters or more: "senha12345678" is longer than
 * the limit and is still the first guess. Written for the languages of the console; the list of whole passwords is common-passwords.txt.
 */
export const COMMON_WORDS = `
senha senhas minha minhasenha minhaconta mudar mudar123 trocar trocarsenha acesso entrar entrada segredo secreta secreto segura seguro padrao teste testes testando
administrador administradora admin gerente usuario cliente sistema servidor painel console internet computador celular notebook empresa escritorio trabalho
brasil brasileiro brasileira saopaulo riodejaneiro minasgerais bahia curitiba salvador recife fortaleza brasilia portugal lisboa
flamengo corinthians palmeiras santos saopaulofc vasco vascodagama gremio internacional cruzeiro atletico botafogo fluminense mengao timao futebol
jesus cristo jesuscristo deus deusefiel deusnocomando senhor senhorjesus nossasenhora maria aparecida anjo gratidao familia
teamo euteamo amor amorzinho meuamor amoreterno paixao saudade princesa princesinha gatinha gatinho lindinha linda lindo querida querido felicidade feliz vida vidaloca
mamae papai filho filha filhos bebe amigo amiga amigos vitoria sucesso esperanca liberdade estrela borboleta
joao jose antonio francisco carlos paulo pedro lucas luiz marcos luis gabriel rafael daniel marcelo bruno eduardo felipe rodrigo gustavo matheus mateus leonardo guilherme thiago tiago fernando
anapaula adriana juliana marcia fernanda patricia aline sandra camila amanda bruna jessica leticia julia luciana vanessa mariana gabriela rafaela larissa beatriz isabela isabella carolina
janeiro fevereiro marco abril maio junho julho agosto setembro outubro novembro dezembro segunda sexta sabado domingo verao inverno primavera
chocolate cachorro pokemon naruto minecraft playstation batman superman pirata dragao
password passw0rd pass passwort welcome letmein login master root superuser changeme default secret iloveyou princess sunshine monkey dragon football baseball shadow hello
contrasena contrasenas clave acceso administrador cambiar hola teamo miamor amorcito espana mexico argentina colombia
motdepasse azerty bonjour soleil doudou chouchou marseille france paris jetaime administrateur loulou
qwerty qwertyuiop qwer asdf asdfgh asdfghjkl zxcv zxcvbn zxcvbnm qazwsx qweasd qweasdzxc 1q2w3e4r 1q2w3e 1qaz2wsx abcd abcabc
`.trim().split(/\s+/)
