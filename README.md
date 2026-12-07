# Vota+ — Consulta de Projetos por Vereador

Projeto de faculdade: site para consultar os projetos legislativos (PLO, PLC, PDL,
PRL e PEMLO) apresentados por vereadores de câmaras municipais que usam o SAPL
(programa Interlegis do Senado). Você escolhe a sua cidade no cadastro, explora os
projetos e segue vereadores para montar sua timeline.

- **Back-end:** Java puro (sem frameworks) com `com.sun.net.httpserver` e Gson.
  Serve os estáticos do front e uma pequena API que busca/filtra os dados no SAPL.
- **Front-end:** React 18 + Vite (pasta `front/`, multi-página — sem roteador
  e sem biblioteca de gráficos; SVG puro). O build gera `front/dist/`, que o
  servidor serve.
- **Documentação:** [`docs/modelagem-banco.md`](docs/modelagem-banco.md) (MER, formas
  normais, modelo físico e DDL) e [`docs/arquitetura.md`](docs/arquitetura.md)
  (como a aplicação funciona por dentro).

## Como subir com Docker (recomendado)

Precisa ter [Docker](https://docs.docker.com/get-docker/) instalado. Na raiz do projeto:

```bash
docker compose up --build
```

Depois acesse **http://localhost:8080** no navegador. Para parar: `Ctrl+C`.

O banco SQLite do container fica no volume nomeado `votaplus-db`, então as contas
criadas sobrevivem a `docker compose up --build` seguintes.

Alternativa sem compose:

```bash
docker build -t votaplus .
docker run --rm -p 8080:8080 votaplus
```

## Como rodar sem Docker

Requisitos: JDK 17 ou superior (os jars do Gson e do SQLite já vêm em `lib/`)
e Node.js 18+ (para construir o front).

```bash
cd front && npm install && npm run build && cd ..
javac -encoding UTF-8 -cp "lib/*" -d bin $(find src -name "*.java")
java -cp "bin:lib/*" com.camera.server.ServidorWeb
```

Acessar **http://localhost:8080** (rodar a partir da raiz do projeto — é lá que o
servidor encontra `front/dist/` e cria o banco SQLite `votaplus.db`).

Para desenvolver o front com hot-reload: `cd front && npm run dev` (recarrega
sozinho e faz proxy de `/api` para o servidor Java na 8080).

## Como usar

1. No menu, vá em **Vereadores**.
2. Digite o nome (ou parte do nome) do vereador e clique em **Buscar**.
3. Se houver mais de um resultado, clique no correto na lista.
4. Veja o cartão do vereador e a tabela com os projetos apresentados.
5. Crie uma conta (botão **Entrar**) e clique em **Seguir** nos vereadores que
   quiser acompanhar — a **Timeline** passa a reunir os projetos deles, mais
   recentes primeiro.

> A primeira busca de projetos pode demorar alguns segundos: a API do SAPL não
> aceita filtros, então o servidor percorre as matérias página a página.
