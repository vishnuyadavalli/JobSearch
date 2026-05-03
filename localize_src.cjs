const fs = require('fs');
const path = require('path');

const srcDir = path.join(__dirname, 'src');

const fileMapping = {
  'anonimizacao.ts': 'anonymization.ts',
  'curriculo-tailored.ts': 'tailored-resume.ts',
  'erros.ts': 'errors.ts',
  'mensagem-recrutador.ts': 'recruiter-message.ts',
  'notificacoes.ts': 'notifications.ts',
};

// Rename files
for (const [oldName, newName] of Object.entries(fileMapping)) {
  const oldPath = path.join(srcDir, oldName);
  const newPath = path.join(srcDir, newName);
  if (fs.existsSync(oldPath)) {
    fs.renameSync(oldPath, newPath);
    console.log(`Renamed ${oldName} to ${newName}`);
  }
}

// Update imports and references in all .ts files
const tsFiles = fs.readdirSync(srcDir).filter(f => f.endsWith('.ts'));

for (const file of tsFiles) {
  const filePath = path.join(srcDir, file);
  let content = fs.readFileSync(filePath, 'utf-8');
  let originalContent = content;

  // Update import paths
  content = content.replace(/anonimizacao(\.js)?/g, 'anonymization$1');
  content = content.replace(/curriculo-tailored(\.js)?/g, 'tailored-resume$1');
  content = content.replace(/erros(\.js)?/g, 'errors$1');
  content = content.replace(/mensagem-recrutador(\.js)?/g, 'recruiter-message$1');
  content = content.replace(/notificacoes(\.js)?/g, 'notifications$1');

  // Update specific Portuguese terms in code
  content = content.replace(/Perfil/g, 'Profile'); // The type
  content = content.replace(/perfilAnonymous/g, 'profileAnonymous');
  content = content.replace(/profileForSystemPrompt/g, 'profileForSystemPrompt');
  content = content.replace(/curriculo_path/g, 'resume_path');
  content = content.replace(/titulo_profissional/g, 'professional_title');
  content = content.replace(/anos_experiencia/g, 'years_experience');
  content = content.replace(/stack_principal/g, 'main_stack');
  content = content.replace(/resumo_profissional/g, 'professional_summary');
  content = content.replace(/pretensao_salarial/g, 'salary_expectation');
  content = content.replace(/modelo_trabalho/g, 'work_model');
  content = content.replace(/cidade/g, 'city');
  content = content.replace(/regra_localizacao/g, 'location_rule');
  content = content.replace(/disponibilidade/g, 'availability');
  content = content.replace(/palavras_chave_busca/g, 'search_keywords');
  content = content.replace(/experiencias/g, 'experiences');
  content = content.replace(/bancos_de_dados/g, 'databases');
  content = content.replace(/metodologias/g, 'methodologies');
  content = content.replace(/informacoes_extras/g, 'extra_info');

  if (content !== originalContent) {
    fs.writeFileSync(filePath, content, 'utf-8');
    console.log(`Updated references in ${file}`);
  }
}
console.log('Done!');
