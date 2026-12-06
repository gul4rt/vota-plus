export default function PaginaIndex() {
  return (
    <>
      <header className="hero">
        <div className="container">
          <h1>Transparência para acompanhar quem representa você.</h1>
          <p className="hero-subtitulo">Consulte projetos, votações e a atuação dos parlamentares em um só lugar.</p>
          <a href="consulta.html" className="botao botao-primario botao-grande">Consultar vereadores</a>
        </div>
      </header>

      <main className="container">
        <section className="secao">
          <div className="grade grade-2">
            <div className="cartao">
              <h2>O que é o Vota+</h2>
              <p>Trazer transparência à atuação dos vereadores: aqui você consulta os projetos
                legislativos apresentados nas câmaras municipais, vê o panorama de produção de
                cada parlamentar em gráficos e pode pedir a uma IA que explique qualquer projeto
                em linguagem simples. Crie a sua conta para seguir os vereadores da sua cidade
                e acompanhar, numa <strong>timeline</strong>, tudo o que eles apresentam.</p>
            </div>
            <div className="cartao">
              <h2>De onde vêm os dados</h2>
              <p>Da API pública do
                {' '}<a href="https://www12.senado.leg.br/institucional/interlegis" target="_blank" rel="noopener">SAPL</a>
                {' '}— Sistema de Apoio ao Processo Legislativo — da câmara da sua cidade, plataforma
                do programa Interlegis do Senado Federal (hoje, quase mil câmaras publicam seus
                dados assim). A consulta é em tempo real; os projetos dos vereadores seguidos
                ficam num espelho local para a timeline abrir instantaneamente.</p>
            </div>
          </div>
        </section>
      </main>
    </>
  );
}
