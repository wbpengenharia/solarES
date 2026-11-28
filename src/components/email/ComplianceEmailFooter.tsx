import { Link } from 'react-router-dom';

interface ComplianceEmailFooterProps {
  companyName: string;
  companyCNPJ: string;
  companyAddress: string;
  unsubscribeUrl?: string;
}

export const ComplianceEmailFooter = ({
  companyName,
  companyCNPJ,
  companyAddress,
  unsubscribeUrl = '#',
}: ComplianceEmailFooterProps) => {
  return (
    <div style={{
      fontSize: '12px',
      color: '#666',
      borderTop: '1px solid #eee',
      paddingTop: '16px',
      marginTop: '24px',
    }}>
      <p style={{ margin: '0 0 8px 0' }}>
        Você recebeu este e-mail porque está cadastrado em {companyName}.
        {' '}
        <Link to={unsubscribeUrl} style={{ color: '#666', textDecoration: 'underline' }}>
          Clique aqui para cancelar a inscrição
        </Link>.
      </p>
      <p style={{ margin: '0 0 4px 0' }}>
        <strong>Razão Social:</strong> {companyName}
      </p>
      <p style={{ margin: '0 0 4px 0' }}>
        <strong>CNPJ:</strong> {companyCNPJ}
      </p>
      <p style={{ margin: '0' }}>
        <strong>Endereço:</strong> {companyAddress}
      </p>
    </div>
  );
};