# Vota+ — Consulta de Projetos por Vereador

Projeto de faculdade: site para consultar os projetos legislativos (PLO, PLC, PDL,
PRL e PEMLO) apresentados por vereadores da **Câmara Municipal de Nova Friburgo**,
usando os dados públicos do [SAPL](https://sapl.novafriburgo.rj.leg.br).

- **Back-end:** Java puro (sem frameworks) com `com.sun.net.httpserver` e Gson.
  Serve as páginas e uma pequena API que busca/filtra os dados no SAPL.
- **Front-end:** HTML, CSS e JavaScript puros (pasta `web/`).

## Como subir com Docker (recomendado)

Precisa ter [Docker](https://docs.docker.com/get-docker/) instalado. Na raiz do projeto:

```bash
docker compose up --build
```

Depois acesse **http://localhost:8080** no navegador. Para parar: `Ctrl+C`.

Alternativa sem compose:

```bash
docker build -t votaplus .
docker run --rm -p 8080:8080 votaplus
```

## Como rodar sem Docker

Requisitos: JDK 17 ou superior (o jar do Gson já vem em `lib/`).

```bash
javac -encoding UTF-8 -cp lib/gson-2.10.1.jar -d bin $(find src -name "*.java")
java -cp bin:lib/gson-2.10.1.jar com.camera.server.ServidorWeb
```

Acessar **http://localhost:8080** (rodar a partir da raiz do projeto).

## Como usar

1. No menu, vá em **Consulta**.
2. Digite o nome (ou parte do nome) do vereador e clique em **Buscar**.
3. Se houver mais de um resultado, clique no correto na lista.
4. Veja o cartão do vereador e a tabela com os projetos apresentados.

> A primeira busca de projetos pode demorar alguns segundos: a API do SAPL não
> aceita filtros, então o servidor percorre as matérias página a página.
