# Instalar o Zapp IPTV em uma TV LG (modo desenvolvedor)

Para quem não quer esperar a LG Content Store. Vale para TVs LG com webOS. A sessão do modo
desenvolvedor expira e precisa ser renovada de tempos em tempos (veja o passo 6).

Você vai precisar de: a TV LG, um computador (Windows, Mac ou Linux) na mesma rede Wi-Fi da TV,
uma conta gratuita em https://webostv.developer.lge.com e o arquivo `com.zappiptv.tv_1.1.3_all.ipk`.

## 1. Ativar o modo desenvolvedor na TV

1. Crie ou entre na sua conta em https://webostv.developer.lge.com e faça login.
2. Na TV, abra a **LG Content Store** e instale o app **Developer Mode**.
3. Abra o **Developer Mode** e entre com a mesma conta.
4. Ligue **Dev Mode Status** (**ON**). A TV reinicia.
5. Abra o app de novo, ligue **Key Server** (**ON**) e anote o **IP da TV** e a **senha (passphrase)** mostrados na tela.

## 2. Instalar as ferramentas no computador

1. Instale o Node.js (https://nodejs.org), versão LTS.
2. No terminal, rode:

```bash
npm install -g @webos-tools/cli
```

## 3. Cadastrar a TV

Troque `IP_DA_TV` pelo IP anotado no passo 1:

```bash
ares-setup-device --add tv -i "host=IP_DA_TV" -i "port=9922" -i "username=prisoner"
```

## 4. Buscar a chave da TV

```bash
ares-novacom --device tv --getkey
```

Digite a senha (passphrase) que aparece no app Developer Mode. Teste com:

```bash
ares-device-info --device tv
```

## 5. Instalar e abrir o app

Na pasta onde está o arquivo `.ipk`:

```bash
ares-install --device tv com.zappiptv.tv_1.1.3_all.ipk
ares-launch --device tv com.zappiptv.tv
```

O Zapp IPTV também aparece na lista de apps da TV.

## 6. Renovar a sessão

O app Developer Mode mostra quanto tempo falta para a sessão expirar. Antes de acabar, abra o app e
toque em **Extend** (**Extend Session**). Se a sessão expirar, o app instalado deixa de abrir e a
TV pede para ligar o modo desenvolvedor de novo; repita o passo 1.

## Problemas comuns

- **Não conecta:** confira se TV e computador estão na mesma rede e se o IP não mudou.
- **Erro de chave:** refaça o passo 4 com a senha atual do app Developer Mode.
- **Lista em http não abre no navegador, mas no app da TV abre:** é esperado, o app da TV aceita http.
